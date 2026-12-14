begin;

-- Both owner RPCs use the same payroll calculation. The employee filter also
-- scopes attendance-hours calculation before reading or pricing work.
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
  monthly_employees as (
    select e.id
    from eligible_employees e
    where exists (
      select 1 from public.employee_wages w where w.employee_id = e.id
        and w.pay_type = 'monthly' and w.effective_from <= p_end_date
    )
  ),
  paid_absences as (
    select e.id as employee_id, holiday.day as work_date
    from public.get_paid_non_working_days(p_start_date, p_end_date) holiday
    cross join monthly_employees e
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
    from public.get_attendance_work_hours(p_start_date, p_end_date, p_employee_id) h
    join eligible_employees e on e.id = h.employee_id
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
    from eligible_employees e left join breakdowns b on b.employee_id = e.id
  )
  select * from employees;
$$;

revoke all on function public.calculate_salary_breakdowns(date, date, uuid) from public, anon, authenticated;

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
    select jsonb_build_object(
      'employees', coalesce(jsonb_agg(to_jsonb(e) order by e.full_name, e.employee_id), '[]'::jsonb),
      'grand_total', coalesce(sum(e.total), 0)
    )
    from public.calculate_salary_breakdowns(p_start_date, p_end_date, null) e
  );
end;
$$;

create or replace function public.get_employee_salary_summary(
  p_employee_id uuid, p_start_date date, p_end_date date
)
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
  if p_employee_id is null then
    raise exception 'Choose an employee.' using errcode = '22023';
  end if;
  if p_start_date is null or p_end_date is null
    or not isfinite(p_start_date) or not isfinite(p_end_date) or p_end_date < p_start_date then
    raise exception 'Choose a valid date range.' using errcode = '22023';
  end if;

  return (
    select to_jsonb(e)
    from public.calculate_salary_breakdowns(p_start_date, p_end_date, p_employee_id) e
  );
end;
$$;

revoke all on function public.get_employee_salary_summary(uuid, date, date) from public, anon, authenticated;
grant execute on function public.get_employee_salary_summary(uuid, date, date) to authenticated;

commit;
