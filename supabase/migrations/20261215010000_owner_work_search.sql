begin;

create extension if not exists pg_trgm with schema extensions;
set local search_path = public, extensions;

alter table public.tasks
  add column if not exists area text check (char_length(area) <= 120),
  add column if not exists project_name text check (char_length(project_name) <= 120);

create index if not exists tasks_area_search_idx on public.tasks using gin (area gin_trgm_ops);
create index if not exists tasks_project_search_idx on public.tasks using gin (project_name gin_trgm_ops);
create index if not exists tasks_area_filter_idx on public.tasks (lower(area)) where area is not null;
create index if not exists tasks_project_filter_idx on public.tasks (lower(project_name)) where project_name is not null;
create index if not exists tasks_created_id_idx on public.tasks (created_at desc, id desc);
create index if not exists task_photos_task_uploaded_id_idx on public.task_photos (task_id, uploaded_at, id);

create table if not exists public.task_work_notes (
  task_id uuid primary key references public.tasks(id) on delete cascade,
  notes text not null check (char_length(notes) between 1 and 2000)
);
alter table public.task_work_notes enable row level security;
revoke all on public.task_work_notes from public, anon, authenticated;

create or replace function public.protect_task_work_labels()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' and not public.is_owner()
    and (new.area, new.project_name) is distinct from (old.area, old.project_name) then
    raise exception 'Owner access required.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace trigger protect_task_work_labels
before update of area, project_name on public.tasks
for each row execute function public.protect_task_work_labels();
revoke all on function public.protect_task_work_labels() from public, anon, authenticated;

create or replace function public.assign_work_tasks(
  p_employee_ids uuid[], p_title text, p_address text, p_lat double precision,
  p_lng double precision, p_due date, p_area text, p_project text, p_notes text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task_ids uuid[];
  notes_text text := nullif(btrim(p_notes), '');
begin
  if not public.is_owner() then
    raise exception 'Owner access required.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_employee_ids), 0) = 0
    or nullif(btrim(p_title), '') is null or nullif(btrim(p_address), '') is null
    or p_lat is null or p_lng is null
    or not (p_lat between -90 and 90 and p_lng between -180 and 180) then
    raise exception 'Choose an employee and provide a task title and location.' using errcode = '22023';
  end if;

  with assigned as (
    insert into public.tasks (
      assigned_to, assigned_by, title, site_address, site_lat, site_lng, due_date, status, area, project_name
    )
    select e.id, auth.uid(), btrim(p_title), btrim(p_address), p_lat, p_lng, p_due, 'pending',
      nullif(btrim(p_area), ''), nullif(btrim(p_project), '')
    from public.employees e
    where e.id = any(p_employee_ids) and e.role = 'employee' and e.is_active
    returning id
  )
  select array_agg(id) into task_ids from assigned;

  if coalesce(cardinality(task_ids), 0) <> cardinality(p_employee_ids) then
    raise exception 'Choose active employees and try again.' using errcode = '22023';
  end if;
  if notes_text is not null then
    insert into public.task_work_notes (task_id, notes)
    select id, notes_text from unnest(task_ids) as t(id);
  end if;
end;
$$;

create or replace function public.get_task_work_values(p_field text, p_query text default '')
returns table(value text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  pattern text := '%' || replace(replace(replace(btrim(coalesce(p_query, '')), '!', '!!'), '%', '!%'), '_', '!_') || '%';
begin
  if not public.is_owner() then
    raise exception 'Owner access required.' using errcode = '42501';
  end if;
  if p_field is null or p_field not in ('area', 'project') then
    raise exception 'Choose area or project.' using errcode = '22023';
  end if;

  return query
  select min(label)
  from (
    select t.area as label from public.tasks t
    where p_field = 'area' and t.area ilike pattern escape '!'
    union all
    select t.project_name from public.tasks t
    where p_field = 'project' and t.project_name ilike pattern escape '!'
  ) labels
  where btrim(label) <> ''
  group by lower(label)
  order by lower(label)
  limit 20;
end;
$$;

create or replace function public.search_owner_work(
  p_query text default '', p_area text default '', p_project text default '',
  p_start date default null, p_end date default null, p_employee uuid default null,
  p_snapshot timestamptz default null, p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  search_text text := nullif(btrim(p_query), '');
  area_filter text := lower(nullif(btrim(p_area), ''));
  project_filter text := lower(nullif(btrim(p_project), ''));
  pattern text := '%' || replace(replace(replace(search_text, '!', '!!'), '%', '!%'), '_', '!_') || '%';
  snapshot_at timestamptz := least(coalesce(p_snapshot, statement_timestamp()), statement_timestamp());
  starts_at timestamptz;
  ends_at timestamptz;
begin
  if not public.is_owner() then
    raise exception 'Owner access required.' using errcode = '42501';
  end if;
  if (p_start is not null and not isfinite(p_start)) or (p_end is not null and not isfinite(p_end))
    or p_end < p_start or p_offset is null or p_offset < 0 then
    raise exception 'Choose a valid date range and page.' using errcode = '22023';
  end if;
  starts_at := p_start::timestamp at time zone 'Europe/London';
  ends_at := (p_end + 1)::timestamp at time zone 'Europe/London';

  return (
    with matches as materialized (
      select t.id, t.title, t.site_address, t.area, t.project_name, t.status, t.due_date,
        t.assigned_to, t.created_at, entry.uploaded_at as completed_at,
        coalesce(entry.uploaded_at, t.created_at) as work_at
      from public.tasks t
      left join lateral (
        select p.uploaded_at from public.task_photos p
        where p.task_id = t.id and p.uploaded_at <= snapshot_at and t.status = 'completed'
        order by p.uploaded_at desc, p.id desc limit 1
      ) entry on true
      where t.created_at <= snapshot_at
        and (p_employee is null or t.assigned_to = p_employee)
        and (area_filter is null or lower(t.area) = area_filter)
        and (project_filter is null or lower(t.project_name) = project_filter)
        and (search_text is null or t.area ilike pattern escape '!' or t.project_name ilike pattern escape '!')
        and (starts_at is null or coalesce(entry.uploaded_at, t.created_at) >= starts_at)
        and (ends_at is null or coalesce(entry.uploaded_at, t.created_at) < ends_at)
    ), page as (
      select m.*, e.full_name as employee_name, n.notes,
        (select count(*) from public.task_photos p
         where p.task_id = m.id and p.uploaded_at <= snapshot_at) as photo_count
      from (
        select * from matches order by work_at desc, id desc limit 12 offset p_offset
      ) m
      join public.employees e on e.id = m.assigned_to
      left join public.task_work_notes n on n.task_id = m.id
    )
    select jsonb_build_object(
      'snapshot', snapshot_at,
      'task_count', case when p_offset = 0 then (select count(*) from matches) end,
      'photo_count', case when p_offset = 0 then (
        select count(*) from matches m join public.task_photos p on p.task_id = m.id
        where p.uploaded_at <= snapshot_at
      ) end,
      'tasks', coalesce(
        (select jsonb_agg(to_jsonb(page) order by page.work_at desc, page.id desc) from page), '[]'::jsonb
      )
    )
  );
end;
$$;

revoke all on function public.assign_work_tasks(uuid[], text, text, double precision, double precision, date, text, text, text)
  from public, anon, authenticated;
revoke all on function public.get_task_work_values(text, text) from public, anon, authenticated;
revoke all on function public.search_owner_work(text, text, text, date, date, uuid, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.assign_work_tasks(uuid[], text, text, double precision, double precision, date, text, text, text)
  to authenticated;
grant execute on function public.get_task_work_values(text, text) to authenticated;
grant execute on function public.search_owner_work(text, text, text, date, date, uuid, timestamptz, integer)
  to authenticated;

commit;
