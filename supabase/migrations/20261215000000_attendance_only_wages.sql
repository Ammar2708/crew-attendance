begin;

-- Apply after 20261214030000_scope_report_wages_to_employee.sql.
-- Hold the lock until the new constraint is in place so no monthly rate can
-- be added between the history check and the change to payroll.
lock table public.employee_wages in access exclusive mode;

do $wage_history$
declare
  monthly_rate_count bigint;
begin
  if to_regprocedure('public.calculate_salary_breakdowns(date,date,uuid)') is null
    or to_regprocedure('public.get_employee_salary_summary(uuid,date,date)') is null then
    raise exception 'Apply the employee report wages migration first.';
  end if;

  select count(*) into monthly_rate_count from public.employee_wages where pay_type = 'monthly';
  if monthly_rate_count > 0 then
    raise exception 'Found % saved monthly wage rate(s). Confirm how to handle them before applying attendance-only wages.',
      monthly_rate_count;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.employee_wages'::regclass
      and conname = 'employee_wages_attendance_pay_type_check'
  ) then
    alter table public.employee_wages add constraint employee_wages_attendance_pay_type_check
      check (pay_type in ('daily', 'hourly'));
  end if;
end;
$wage_history$;

-- New lunch rules need no region. Keep previously stored settings and dates.
alter table public.payroll_work_rules alter column bank_holiday_region drop not null;

-- The two existing owner-only RPCs still call this private calculation.
create or replace function public.calculate_salary_breakdowns(
  p_start_date date, p_end_date date, p_employee_id uuid
)
returns table (
  employee_id uuid, full_name text, has_wage boolean, days_present numeric,
  regular_hours numeric, overtime_hours numeric, unrated_days numeric,
  unrated_hours numeric, total numeric, lines jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  with eligible_employees as (
    select e.id, e.full_name
    from public.employees e
    where e.role = 'employee' and e.is_active
      and (p_employee_id is null or e.id = p_employee_id)
  ),
  presence as (
    select distinct a.employee_id, a.date as work_date
    from public.attendance a
    join eligible_employees e on e.id = a.employee_id
    where a.date between p_start_date and p_end_date
  ),
  activity as (
    select p.employee_id, p.work_date, 1 as days_present,
      0::numeric as regular_hours, 0::numeric as overtime_hours
    from presence p
    union all
    select h.employee_id, h.work_date, 0, h.regular_hours, h.overtime_hours
    from public.get_attendance_work_hours(p_start_date, p_end_date, p_employee_id) h
    join eligible_employees e on e.id = h.employee_id
    where h.regular_hours > 0 or h.overtime_hours > 0
  ),
  rated_activity as (
    select a.*, w.id as wage_id, w.pay_type, w.rate,
      case when w.pay_type = 'hourly' then coalesce(w.overtime_rate, w.rate) end as overtime_rate,
      w.effective_from
    from activity a
    left join lateral (
      select wage.id, wage.pay_type, wage.rate, wage.overtime_rate, wage.effective_from
      from public.employee_wages wage
      where wage.employee_id = a.employee_id and wage.effective_from <= a.work_date
      order by wage.effective_from desc limit 1
    ) w on true
  ),
  segments as (
    select employee_id, wage_id, pay_type, rate, overtime_rate, effective_from,
      sum(days_present) as days_present,
      sum(regular_hours) as regular_hours, sum(overtime_hours) as overtime_hours
    from rated_activity
    group by employee_id, wage_id, pay_type, rate, overtime_rate, effective_from
  ),
  priced as (
    select s.*,
      case s.pay_type
        when 'daily' then s.days_present * s.rate
        when 'hourly' then s.regular_hours * s.rate + s.overtime_hours * s.overtime_rate
      end as raw_pay
    from segments s
  ),
  rounded as (
    select p.*,
      round(sum(raw_pay) over employee_lines, 2)
      - coalesce(round(sum(raw_pay) over employee_previous_lines, 2), 0) as total
    from priced p
    window employee_lines as (
      partition by employee_id order by effective_from
      rows between unbounded preceding and current row
    ), employee_previous_lines as (
      partition by employee_id order by effective_from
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
        'effective_from', effective_from, 'days_present', days_present,
        'regular_hours', regular_hours, 'overtime_hours', overtime_hours, 'total', total
      ) order by effective_from) filter (where wage_id is not null), '[]'::jsonb) as lines
    from rounded group by employee_id
  )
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
  from eligible_employees e left join breakdowns b on b.employee_id = e.id;
$$;

commit;
