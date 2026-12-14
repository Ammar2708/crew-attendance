begin;

alter table public.task_photos
  add column if not exists captured_at timestamptz,
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists accuracy double precision,
  add column if not exists address text,
  add column if not exists location_status text not null default 'unavailable',
  add column if not exists server_timestamp boolean not null default false;

alter table public.task_photos
  alter column captured_at set default now();

-- Use the upload time as a legacy timestamp where capture time is missing.
-- Existing capture times and their verification flags are preserved.
update public.task_photos
set captured_at = uploaded_at,
    server_timestamp = false
where captured_at is null and uploaded_at is not null;

do $task_photo_constraints$
begin
  if not exists (select 1 from public.task_photos where captured_at is null) then
    alter table public.task_photos alter column captured_at set not null;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.task_photos'::regclass and conname = 'task_photos_location_check'
  ) then
    -- Enforce the rule for new writes without rejecting pre-existing metadata.
    alter table public.task_photos add constraint task_photos_location_check check (
      location_status is not null and (
        (location_status = 'unavailable' and latitude is null and longitude is null
          and accuracy is null and address is null)
        or (location_status = 'available' and latitude is not null and longitude is not null
          and latitude between -90 and 90 and longitude between -180 and 180
          and (accuracy is null or (accuracy >= 0 and accuracy < 'Infinity'::double precision))
          and (address is null or char_length(address) <= 500))
      )
    ) not valid;
  end if;
end;
$task_photo_constraints$;

-- Share photo references under the existing task RLS policy. Allow audit
-- reads and new writes only through the checked functions below.
alter table public.task_photos enable row level security;
revoke all on public.task_photos from public, anon, authenticated;
revoke all (captured_at, latitude, longitude, accuracy, address, location_status, server_timestamp)
  on public.task_photos from public, anon, authenticated;
grant select (id, task_id, photo_url, source, uploaded_at) on public.task_photos to authenticated;

create table if not exists public.task_photo_captures (
  id uuid primary key,
  task_id uuid not null references public.tasks(id) on delete cascade,
  captured_by uuid not null references public.employees(id) on delete cascade,
  captured_at timestamptz not null default now()
);
alter table public.task_photo_captures enable row level security;
revoke all on public.task_photo_captures from public, anon, authenticated;
create index if not exists task_photo_captures_task_idx on public.task_photo_captures(task_id);

create or replace function public.begin_task_photo_capture(p_task_id uuid, p_photo_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.can_access_task(p_task_id) then
    raise exception 'Task access denied.' using errcode = '42501';
  end if;

  insert into public.task_photo_captures (id, task_id, captured_by)
  select p_photo_id, t.id, (select auth.uid())
  from public.tasks t
  where t.id = p_task_id and t.status <> 'completed'
  on conflict (id) do nothing;
  if not found then
    raise exception 'Unable to record the capture. Refresh the task and try again.';
  end if;
end;
$$;

create or replace function public.submit_task_completion_photos(p_task_id uuid, p_photos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task_status text;
  photo_count integer;
  inserted_count integer;
begin
  if not public.can_access_task(p_task_id) then
    raise exception 'Task access denied.' using errcode = '42501';
  end if;
  if p_photos is null or jsonb_typeof(p_photos) <> 'array' then
    raise exception 'Add at least one camera photo.' using errcode = '22023';
  end if;
  photo_count := jsonb_array_length(p_photos);
  if photo_count = 0 then
    raise exception 'Add at least one camera photo.' using errcode = '22023';
  end if;

  select t.status into task_status from public.tasks t
  where t.id = p_task_id and (t.assigned_to = (select auth.uid()) or public.is_owner())
  for update;
  if not found then
    raise exception 'Task access denied.' using errcode = '42501';
  end if;

  if task_status = 'completed' then
    -- A repeat request can follow a successful commit whose response was lost.
    if (select count(distinct p.id) from jsonb_to_recordset(p_photos) as p(id uuid, photo_url text)
        join public.task_photos saved on saved.id = p.id and saved.photo_url = p.photo_url
        where saved.task_id = p_task_id) = photo_count then
      return;
    end if;
    raise exception 'This task has already been completed. Reopen it to see the submitted photos.';
  end if;

  insert into public.task_photos (
    id, task_id, photo_url, source, captured_at, latitude, longitude, accuracy, address,
    location_status, server_timestamp
  )
  select c.id, c.task_id, p.photo_url, 'camera', c.captured_at,
    p.latitude, p.longitude, p.accuracy, nullif(btrim(p.address), ''),
    case when p.latitude is not null and p.longitude is not null then 'available' else 'unavailable' end,
    true
  from jsonb_to_recordset(p_photos) as p(
    id uuid, photo_url text, latitude double precision, longitude double precision,
    accuracy double precision, address text
  )
  join public.task_photo_captures c on c.id = p.id and c.task_id = p_task_id
    and c.captured_by = (select auth.uid())
  join storage.objects o on o.bucket_id = 'task-photos' and o.name = p.photo_url
  where pg_catalog.split_part(p.photo_url, '.', 1) = p_task_id::text || '/capture-' || c.id::text;

  get diagnostics inserted_count = row_count;
  if inserted_count <> photo_count then
    raise exception 'A photo is missing or its capture could not be verified. Take the photo again.';
  end if;

  update public.tasks set status = 'completed' where id = p_task_id;
  delete from public.task_photo_captures c where c.task_id = p_task_id;
end;
$$;

create or replace function public.get_task_photo_audit(p_photo_ids uuid[])
returns table (
  id uuid, captured_at timestamptz, latitude double precision, longitude double precision,
  accuracy double precision, address text, location_status text, server_timestamp boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'Owner access required.' using errcode = '42501';
  end if;
  return query
    select p.id, p.captured_at, p.latitude, p.longitude, p.accuracy, p.address,
      p.location_status, p.server_timestamp
    from public.task_photos p where p.id = any(p_photo_ids);
end;
$$;

revoke all on function public.begin_task_photo_capture(uuid, uuid) from public, anon, authenticated;
revoke all on function public.submit_task_completion_photos(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.get_task_photo_audit(uuid[]) from public, anon, authenticated;
grant execute on function public.begin_task_photo_capture(uuid, uuid) to authenticated;
grant execute on function public.submit_task_completion_photos(uuid, jsonb) to authenticated;
grant execute on function public.get_task_photo_audit(uuid[]) to authenticated;

create table if not exists public.employee_wages (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  pay_type text not null check (pay_type in ('daily', 'hourly', 'monthly')),
  rate numeric(14, 2) not null check (rate >= 0 and rate <> 'NaN'::numeric),
  overtime_rate numeric(14, 2) check (overtime_rate >= 0 and overtime_rate <> 'NaN'::numeric),
  effective_from date not null check (isfinite(effective_from)),
  created_at timestamptz not null default now(),
  unique (employee_id, effective_from)
);

alter table public.employee_wages enable row level security;
revoke all on public.employee_wages from public, anon, authenticated;
grant select, insert, update, delete on public.employee_wages to authenticated;

drop policy if exists employee_wages_select_owner on public.employee_wages;
drop policy if exists employee_wages_insert_owner on public.employee_wages;
drop policy if exists employee_wages_update_owner on public.employee_wages;
drop policy if exists employee_wages_delete_owner on public.employee_wages;

create policy employee_wages_select_owner on public.employee_wages
  for select to authenticated using ((select public.is_owner()));
create policy employee_wages_insert_owner on public.employee_wages
  for insert to authenticated with check ((select public.is_owner()));
create policy employee_wages_update_owner on public.employee_wages
  for update to authenticated using ((select public.is_owner())) with check ((select public.is_owner()));
create policy employee_wages_delete_owner on public.employee_wages
  for delete to authenticated using ((select public.is_owner()));

do $install_salary_summary$
begin
  -- The work-rules migration can already be in place on manually updated databases.
  if exists (
    select 1 from pg_catalog.pg_proc
    where oid = to_regprocedure('public.get_salary_summary(date,date)')
      and (
        (position('public.get_paid_non_working_days(' in prosrc) > 0
          and position('public.get_attendance_work_hours(' in prosrc) > 0)
        or position('public.calculate_salary_breakdowns(' in prosrc) > 0
      )
  ) then
    return;
  end if;

create or replace function public.get_salary_summary(p_start_date date, p_end_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'Owner access required.' using errcode = '42501';
  end if;
  if p_start_date is null or p_end_date is null
    or not isfinite(p_start_date) or not isfinite(p_end_date) or p_end_date < p_start_date then
    raise exception 'Choose a valid date range.' using errcode = '22023';
  end if;

  return (
    with bounds as (
      select p_start_date::timestamp at time zone 'Europe/London' as starts_at,
        (p_end_date + 1)::timestamp at time zone 'Europe/London' as ends_at
    ),
    presence as (
      select distinct a.employee_id, a.date as work_date, 1 as days_present,
        0::numeric as regular_hours, 0::numeric as overtime_hours
      from public.attendance a where a.date between p_start_date and p_end_date
    ),
    -- Clip closed shifts to London business days, then take overlap with
    -- 08:00–17:00 and 17:00–midnight.
    shift_days as (
      select a.employee_id, a.clock_in_time, a.clock_out_time, d.day::date as work_date
      from public.attendance a cross join bounds b
      cross join lateral generate_series(
        greatest((a.clock_in_time at time zone 'Europe/London')::date, p_start_date)::timestamp,
        least(((a.clock_out_time - interval '1 microsecond') at time zone 'Europe/London')::date,
          p_end_date)::timestamp,
        interval '1 day'
      ) as d(day)
      where a.clock_out_time > a.clock_in_time and a.clock_out_time > b.starts_at
        and a.clock_in_time < b.ends_at
    ),
    day_hours as (
      select s.employee_id, s.work_date, 0 as days_present,
        greatest(0, extract(epoch from least(s.clock_out_time, w.regular_end)
          - greatest(s.clock_in_time, w.regular_start))) / 3600 as regular_hours,
        greatest(0, extract(epoch from least(s.clock_out_time, w.day_end)
          - greatest(s.clock_in_time, w.regular_end))) / 3600 as overtime_hours
      from shift_days s
      cross join lateral (
        select (s.work_date + time '08:00') at time zone 'Europe/London' as regular_start,
          (s.work_date + time '17:00') at time zone 'Europe/London' as regular_end,
          (s.work_date + 1)::timestamp at time zone 'Europe/London' as day_end
      ) w
    ),
    activity as (
      select * from presence
      union all
      select * from day_hours where regular_hours > 0 or overtime_hours > 0
    ),
    rated_activity as (
      select a.*, w.id as wage_id, w.pay_type, w.rate,
        case when w.pay_type = 'hourly' then coalesce(w.overtime_rate, w.rate) end as overtime_rate,
        w.effective_from,
        case when w.pay_type = 'monthly' then date_trunc('month', a.work_date::timestamp)::date end as month
      from activity a
      left join lateral (
        select wage.* from public.employee_wages wage
        where wage.employee_id = a.employee_id and wage.effective_from <= a.work_date
        order by wage.effective_from desc limit 1
      ) w on true
    ),
    segments as (
      select employee_id, wage_id, pay_type, rate, overtime_rate, effective_from, month,
        sum(days_present) as days_present, sum(regular_hours) as regular_hours, sum(overtime_hours) as overtime_hours
      from rated_activity group by employee_id, wage_id, pay_type, rate, overtime_rate, effective_from, month
    ),
    priced as (
      select s.*, calendar.working_days,
        case s.pay_type
          when 'daily' then s.days_present * s.rate
          when 'hourly' then s.regular_hours * s.rate + s.overtime_hours * s.overtime_rate
          when 'monthly' then s.rate * s.days_present / calendar.working_days
        end as raw_pay
      from segments s
      left join lateral (
        select count(*)::integer as working_days
        from generate_series(s.month::timestamp, s.month + interval '1 month - 1 day', interval '1 day') d(day)
        where extract(isodow from d.day) between 1 and 5
      ) calendar on s.month is not null
    ),
    rounded as (
      select p.*,
        -- Carry fractional pennies forward so line totals reconcile with
        -- pay rounded once per employee for the selected period.
        round(sum(raw_pay) over employee_lines, 2)
        - coalesce(round(sum(raw_pay) over employee_previous_lines, 2), 0) as total
      from priced p
      window employee_lines as (
        partition by employee_id order by effective_from, month
        rows between unbounded preceding and current row
      ), employee_previous_lines as (
        partition by employee_id order by effective_from, month
        rows between unbounded preceding and 1 preceding
      )
    ),
    breakdowns as (
      select employee_id, sum(days_present) as days_present, sum(regular_hours) as regular_hours,
        sum(overtime_hours) as overtime_hours,
        coalesce(sum(days_present) filter (where wage_id is null), 0) as unrated_days,
        coalesce(sum(regular_hours + overtime_hours) filter (where wage_id is null), 0) as unrated_hours,
        coalesce(sum(total) filter (where wage_id is not null), 0) as total,
        coalesce(jsonb_agg(jsonb_build_object(
          'pay_type', pay_type, 'rate', rate, 'overtime_rate', overtime_rate,
          'effective_from', effective_from, 'month', month, 'working_days', working_days,
          'days_present', days_present, 'regular_hours', regular_hours, 'overtime_hours', overtime_hours,
          'total', total
        ) order by effective_from, month) filter (where wage_id is not null), '[]'::jsonb) as lines
      from rounded group by employee_id
    ),
    employees as (
      select e.id as employee_id, e.full_name,
        exists (select 1 from public.employee_wages w
          where w.employee_id = e.id and w.effective_from <= p_end_date) as has_wage,
        coalesce(b.days_present, 0) as days_present,
        coalesce(b.regular_hours, 0) as regular_hours,
        coalesce(b.overtime_hours, 0) as overtime_hours,
        coalesce(b.unrated_days, 0) as unrated_days,
        coalesce(b.unrated_hours, 0) as unrated_hours,
        coalesce(b.total, 0) as total,
        coalesce(b.lines, '[]'::jsonb) as lines
      from public.employees e left join breakdowns b on b.employee_id = e.id
    )
    select jsonb_build_object(
      'employees', coalesce(jsonb_agg(to_jsonb(e) order by e.full_name, e.employee_id), '[]'::jsonb),
      'grand_total', coalesce(sum(e.total), 0)
    ) from employees e
  );
end;
$$;
end;
$install_salary_summary$;

revoke all on function public.get_salary_summary(date, date) from public, anon, authenticated;
grant execute on function public.get_salary_summary(date, date) to authenticated;

commit;
