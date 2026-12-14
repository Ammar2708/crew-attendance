begin;

create table public.payroll_work_rules (
  effective_from date primary key check (isfinite(effective_from)),
  bank_holiday_region text not null
    check (bank_holiday_region in ('england-and-wales', 'scotland', 'northern-ireland')),
  lunch_start_minute smallint,
  lunch_minutes smallint not null default 0,
  check (
    (lunch_minutes = 0 and lunch_start_minute is null)
    or (lunch_minutes > 0 and lunch_start_minute is not null
      and lunch_start_minute >= 8 * 60 and lunch_start_minute + lunch_minutes <= 17 * 60)
  )
);

create table public.payroll_paid_days (
  day date not null check (isfinite(day)),
  region text not null check (region in ('company', 'england-and-wales', 'scotland', 'northern-ireland')),
  primary key (day, region)
);

alter table public.payroll_work_rules enable row level security;
alter table public.payroll_paid_days enable row level security;
revoke all on public.payroll_work_rules, public.payroll_paid_days from public, anon, authenticated;
grant select, insert, update on public.payroll_work_rules to authenticated;
grant select, insert, delete on public.payroll_paid_days to authenticated;

create policy payroll_work_rules_active_read on public.payroll_work_rules
  for select to authenticated using ((select public.is_active_employee()));
create policy payroll_work_rules_owner_insert on public.payroll_work_rules
  for insert to authenticated with check ((select public.is_owner()));
create policy payroll_work_rules_owner_update on public.payroll_work_rules
  for update to authenticated using ((select public.is_owner())) with check ((select public.is_owner()));

create policy payroll_paid_days_active_read on public.payroll_paid_days
  for select to authenticated using ((select public.is_active_employee()));
create policy payroll_paid_days_owner_insert on public.payroll_paid_days
  for insert to authenticated with check ((select public.is_owner()));
create policy payroll_paid_days_owner_remove_closures on public.payroll_paid_days
  for delete to authenticated using (region = 'company' and (select public.is_owner()));

-- Snapshot of the official GOV.UK bank holiday feed, including substitute
-- days and regional holidays. Owners can import newly published dates.
insert into public.payroll_paid_days (region, day)
select calendar.region, dates.day::date
from (values
    ('england-and-wales', '2021-01-01 2021-04-02 2021-04-05 2021-05-03 2021-05-31 2021-08-30 2021-12-27 2021-12-28'),
    ('england-and-wales', '2022-01-03 2022-04-15 2022-04-18 2022-05-02 2022-06-02 2022-06-03 2022-08-29 2022-09-19 2022-12-26 2022-12-27'),
    ('england-and-wales', '2023-01-02 2023-04-07 2023-04-10 2023-05-01 2023-05-08 2023-05-29 2023-08-28 2023-12-25 2023-12-26'),
    ('england-and-wales', '2024-01-01 2024-03-29 2024-04-01 2024-05-06 2024-05-27 2024-08-26 2024-12-25 2024-12-26'),
    ('england-and-wales', '2025-01-01 2025-04-18 2025-04-21 2025-05-05 2025-05-26 2025-08-25 2025-12-25 2025-12-26'),
    ('england-and-wales', '2026-01-01 2026-04-03 2026-04-06 2026-05-04 2026-05-25 2026-08-31 2026-12-25 2026-12-28'),
    ('england-and-wales', '2027-01-01 2027-03-26 2027-03-29 2027-05-03 2027-05-31 2027-08-30 2027-12-27 2027-12-28'),
    ('england-and-wales', '2028-01-03 2028-04-14 2028-04-17 2028-05-01 2028-05-29 2028-08-28 2028-12-25 2028-12-26'),
    ('england-and-wales', '2029-01-01 2029-03-30 2029-04-02 2029-05-07 2029-05-28 2029-08-27 2029-12-25 2029-12-26'),
    ('scotland', '2021-01-01 2021-01-04 2021-04-02 2021-05-03 2021-05-31 2021-08-02 2021-11-30 2021-12-27 2021-12-28'),
    ('scotland', '2022-01-03 2022-01-04 2022-04-15 2022-05-02 2022-06-02 2022-06-03 2022-08-01 2022-09-19 2022-11-30 2022-12-26 2022-12-27'),
    ('scotland', '2023-01-02 2023-01-03 2023-04-07 2023-05-01 2023-05-08 2023-05-29 2023-08-07 2023-11-30 2023-12-25 2023-12-26'),
    ('scotland', '2024-01-01 2024-01-02 2024-03-29 2024-05-06 2024-05-27 2024-08-05 2024-12-02 2024-12-25 2024-12-26'),
    ('scotland', '2025-01-01 2025-01-02 2025-04-18 2025-05-05 2025-05-26 2025-08-04 2025-12-01 2025-12-25 2025-12-26'),
    ('scotland', '2026-01-01 2026-01-02 2026-04-03 2026-05-04 2026-05-25 2026-06-15 2026-08-03 2026-11-30 2026-12-25 2026-12-28'),
    ('scotland', '2027-01-01 2027-01-04 2027-03-26 2027-05-03 2027-05-31 2027-08-02 2027-11-30 2027-12-27 2027-12-28'),
    ('scotland', '2028-01-03 2028-01-04 2028-04-14 2028-05-01 2028-05-29 2028-08-07 2028-11-30 2028-12-25 2028-12-26'),
    ('scotland', '2029-01-01 2029-01-02 2029-03-30 2029-05-07 2029-05-28 2029-08-06 2029-11-30 2029-12-25 2029-12-26'),
    ('northern-ireland', '2021-01-01 2021-03-17 2021-04-02 2021-04-05 2021-05-03 2021-05-31 2021-07-12 2021-08-30 2021-12-27 2021-12-28'),
    ('northern-ireland', '2022-01-03 2022-03-17 2022-04-15 2022-04-18 2022-05-02 2022-06-02 2022-06-03 2022-07-12 2022-08-29 2022-09-19 2022-12-26 2022-12-27'),
    ('northern-ireland', '2023-01-02 2023-03-17 2023-04-07 2023-04-10 2023-05-01 2023-05-08 2023-05-29 2023-07-12 2023-08-28 2023-12-25 2023-12-26'),
    ('northern-ireland', '2024-01-01 2024-03-18 2024-03-29 2024-04-01 2024-05-06 2024-05-27 2024-07-12 2024-08-26 2024-12-25 2024-12-26'),
    ('northern-ireland', '2025-01-01 2025-03-17 2025-04-18 2025-04-21 2025-05-05 2025-05-26 2025-07-14 2025-08-25 2025-12-25 2025-12-26'),
    ('northern-ireland', '2026-01-01 2026-03-17 2026-04-03 2026-04-06 2026-05-04 2026-05-25 2026-07-13 2026-08-31 2026-12-25 2026-12-28'),
    ('northern-ireland', '2027-01-01 2027-03-17 2027-03-26 2027-03-29 2027-05-03 2027-05-31 2027-07-12 2027-08-30 2027-12-27 2027-12-28'),
    ('northern-ireland', '2028-01-03 2028-03-17 2028-04-14 2028-04-17 2028-05-01 2028-05-29 2028-07-12 2028-08-28 2028-12-25 2028-12-26'),
    ('northern-ireland', '2029-01-01 2029-03-19 2029-03-30 2029-04-02 2029-05-07 2029-05-28 2029-07-12 2029-08-27 2029-12-25 2029-12-26')
) calendar(region, dates)
cross join lateral unnest(string_to_array(calendar.dates, ' ')) dates(day);

-- Preserve paid-day eligibility for periods before an employee is archived.
-- Legacy archives lack this date and use their last recorded attendance.
alter table public.employees add column archived_on date;

create function public.set_employee_archived_on()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.is_active then
    new.archived_on := null;
  elsif tg_op = 'INSERT' or old.is_active then
    new.archived_on := (now() at time zone 'Europe/London')::date;
  else
    new.archived_on := old.archived_on;
  end if;
  return new;
end;
$$;

create trigger employees_archived_on
before insert or update of is_active, archived_on on public.employees
for each row execute function public.set_employee_archived_on();

revoke all on function public.set_employee_archived_on() from public, anon, authenticated;

create function public.get_paid_non_working_days(p_start_date date, p_end_date date)
returns table(day date)
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct calendar.day
  from public.payroll_paid_days calendar
  left join lateral (
    select rule.bank_holiday_region from public.payroll_work_rules rule
    where rule.effective_from <= calendar.day
    order by rule.effective_from desc limit 1
  ) settings on true
  where calendar.day between p_start_date and p_end_date
    and extract(isodow from calendar.day) between 1 and 5
    and calendar.region in ('company', coalesce(settings.bank_holiday_region, 'england-and-wales'));
$$;

revoke all on function public.get_paid_non_working_days(date, date) from public, anon, authenticated;
grant execute on function public.get_paid_non_working_days(date, date) to authenticated;

-- Shared by payroll and attendance screens. Existing attendance RLS applies
-- to direct calls. Closed shifts are split at London business-day boundaries.
create function public.get_attendance_work_hours(
  p_start_date date, p_end_date date, p_employee_id uuid default null
)
returns table (
  employee_id uuid, work_date date, total_hours numeric,
  regular_hours numeric, overtime_hours numeric, unpaid_lunch_hours numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  with bounds as (
    select p_start_date::timestamp at time zone 'Europe/London' as starts_at,
      (p_end_date + 1)::timestamp at time zone 'Europe/London' as ends_at
    where isfinite(p_start_date) and isfinite(p_end_date) and p_end_date >= p_start_date
  ),
  shift_days as (
    select a.employee_id, a.clock_in_time, a.clock_out_time, d.day::date as work_date
    from public.attendance a cross join bounds b
    cross join lateral generate_series(
      greatest((a.clock_in_time at time zone 'Europe/London')::date, p_start_date)::timestamp,
      least(((a.clock_out_time - interval '1 microsecond') at time zone 'Europe/London')::date,
        p_end_date)::timestamp,
      interval '1 day'
    ) d(day)
    where (p_employee_id is null or a.employee_id = p_employee_id)
      and a.clock_out_time > a.clock_in_time and a.clock_out_time > b.starts_at
      and a.clock_in_time < b.ends_at
  ),
  shift_hours as (
    select s.employee_id, s.work_date,
      extract(epoch from least(s.clock_out_time, w.day_end)
        - greatest(s.clock_in_time, w.day_start)) as total_seconds,
      greatest(0, extract(epoch from least(s.clock_out_time, w.regular_end)
        - greatest(s.clock_in_time, w.regular_start))) as regular_seconds,
      greatest(0, extract(epoch from least(s.clock_out_time, w.day_end)
        - greatest(s.clock_in_time, w.regular_end))) as overtime_seconds,
      case when rules.lunch_minutes > 0 then greatest(s.clock_in_time, w.lunch_start) end as lunch_start,
      case when rules.lunch_minutes > 0 then least(s.clock_out_time, w.lunch_end) end as lunch_end
    from shift_days s
    left join lateral (
      select rule.lunch_start_minute, rule.lunch_minutes from public.payroll_work_rules rule
      where rule.effective_from <= s.work_date
      order by rule.effective_from desc limit 1
    ) rules on true
    cross join lateral (
      select s.work_date::timestamp at time zone 'Europe/London' as day_start,
        (s.work_date + time '08:00') at time zone 'Europe/London' as regular_start,
        (s.work_date + time '17:00') at time zone 'Europe/London' as regular_end,
        (s.work_date + 1)::timestamp at time zone 'Europe/London' as day_end,
        (s.work_date + make_interval(mins => rules.lunch_start_minute))
          at time zone 'Europe/London' as lunch_start,
        (s.work_date + make_interval(mins => rules.lunch_start_minute + rules.lunch_minutes))
          at time zone 'Europe/London' as lunch_end
    ) w
  ),
  day_hours as (
    select s.employee_id, s.work_date,
      sum(s.total_seconds) as total_seconds,
      sum(s.regular_seconds) as regular_seconds,
      sum(s.overtime_seconds) as overtime_seconds,
      range_agg(tstzrange(s.lunch_start, s.lunch_end)) filter (where s.lunch_end > s.lunch_start) as lunch
    from shift_hours s group by s.employee_id, s.work_date
  )
  select d.employee_id, d.work_date,
    (d.total_seconds - lunch.seconds) / 3600,
    (d.regular_seconds - lunch.seconds) / 3600,
    d.overtime_seconds / 3600,
    lunch.seconds / 3600
  from day_hours d
  cross join lateral (
    select coalesce(sum(extract(epoch from upper(segment) - lower(segment))), 0) as seconds
    from unnest(d.lunch) segment
  ) lunch;
$$;

revoke all on function public.get_attendance_work_hours(date, date, uuid) from public, anon, authenticated;
grant execute on function public.get_attendance_work_hours(date, date, uuid) to authenticated;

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
    with presence as (
      select distinct a.employee_id, a.date as work_date
      from public.attendance a where a.date between p_start_date and p_end_date
    ),
    holiday_eligibility as (
      select e.id,
        case when e.is_active then 'infinity'::date
          else coalesce(e.archived_on, (select max(a.date) from public.attendance a where a.employee_id = e.id)) end
          as ends_on
      from public.employees e
      where exists (
        select 1 from public.employee_wages w where w.employee_id = e.id
          and w.pay_type = 'monthly' and w.effective_from <= p_end_date
      )
    ),
    paid_absences as (
      select e.id as employee_id, holiday.day as work_date
      from public.get_paid_non_working_days(p_start_date, p_end_date) holiday
      join holiday_eligibility e on holiday.day <= e.ends_on
      where not exists (
        select 1 from presence p where p.employee_id = e.id and p.work_date = holiday.day
      )
    ),
    activity as (
      select p.employee_id, p.work_date, 1 as days_present, 0 as paid_non_working_days,
        0::numeric as regular_hours, 0::numeric as overtime_hours
      from presence p
      union all
      select h.employee_id, h.work_date, 0, 0, h.regular_hours, h.overtime_hours
      from public.get_attendance_work_hours(p_start_date, p_end_date) h
      where h.regular_hours > 0 or h.overtime_hours > 0
      union all
      select h.employee_id, h.work_date, 0, 1, 0, 0 from paid_absences h
    ),
    rated_activity as (
      select a.*, w.id as wage_id, w.pay_type, w.rate,
        case when w.pay_type = 'hourly' then coalesce(w.overtime_rate, w.rate) end as overtime_rate,
        w.effective_from,
        case when w.pay_type = 'monthly' then date_trunc('month', a.work_date::timestamp)::date end as month,
        case when w.pay_type = 'monthly' and extract(isodow from a.work_date) between 1 and 5
          then a.days_present + a.paid_non_working_days else 0 end as paid_days
      from activity a
      left join lateral (
        select wage.* from public.employee_wages wage
        where wage.employee_id = a.employee_id and wage.effective_from <= a.work_date
        order by wage.effective_from desc limit 1
      ) w on true
      where a.paid_non_working_days = 0 or w.pay_type = 'monthly'
    ),
    segments as (
      select employee_id, wage_id, pay_type, rate, overtime_rate, effective_from, month,
        sum(days_present) as days_present, sum(paid_days) as paid_days,
        sum(paid_non_working_days) as paid_non_working_days,
        sum(regular_hours) as regular_hours, sum(overtime_hours) as overtime_hours
      from rated_activity group by employee_id, wage_id, pay_type, rate, overtime_rate, effective_from, month
    ),
    priced as (
      select s.*, calendar.working_days,
        case s.pay_type
          when 'daily' then s.days_present * s.rate
          when 'hourly' then s.regular_hours * s.rate + s.overtime_hours * s.overtime_rate
          when 'monthly' then s.rate * s.paid_days / calendar.working_days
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
          'days_present', days_present, 'paid_days', paid_days, 'paid_non_working_days', paid_non_working_days,
          'regular_hours', regular_hours, 'overtime_hours', overtime_hours, 'total', total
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

commit;
