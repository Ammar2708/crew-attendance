-- Run after all migrations on an isolated test database. Fixtures roll back.
begin;
set local time zone 'Europe/London';

insert into auth.users (id) values
  ('55241000-0000-4000-8000-000000000001'),
  ('55241000-0000-4000-8000-000000000002'),
  ('55241000-0000-4000-8000-000000000003'),
  ('55241000-0000-4000-8000-000000000004');

insert into public.employees (id, full_name, phone, role) values
  ('55241000-0000-4000-8000-000000000001', 'Fixture Owner', '000', 'owner'),
  ('55241000-0000-4000-8000-000000000002', 'Fixture Daily', '000', 'employee'),
  ('55241000-0000-4000-8000-000000000003', 'Fixture Hourly', '000', 'employee'),
  ('55241000-0000-4000-8000-000000000004', 'Fixture Unrated', '000', 'employee');

set local role authenticated;
select set_config('request.jwt.claim.sub', '55241000-0000-4000-8000-000000000001', true);

insert into public.employee_wages (employee_id, pay_type, rate, overtime_rate, effective_from) values
  ('55241000-0000-4000-8000-000000000001', 'daily', 999, null, '2026-12-01'),
  ('55241000-0000-4000-8000-000000000002', 'daily', 120, null, '2026-12-01'),
  ('55241000-0000-4000-8000-000000000002', 'daily', 140, null, '2026-12-27'),
  ('55241000-0000-4000-8000-000000000003', 'hourly', 10, 15, '2026-12-01'),
  ('55241000-0000-4000-8000-000000000003', 'hourly', 12, null, '2026-12-27'),
  ('55241000-0000-4000-8000-000000000004', 'daily', 110, null, '2027-01-01');

insert into public.attendance (employee_id, date, clock_in_time, clock_out_time, clock_in_lat, clock_in_lng) values
  ('55241000-0000-4000-8000-000000000001', '2026-12-24', '2026-12-24 08:00Z', '2026-12-24 17:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000002', '2026-12-25', '2026-12-25 08:00Z', '2026-12-25 12:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000002', '2026-12-25', '2026-12-25 12:30Z', '2026-12-25 17:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000002', '2026-12-26', '2026-12-26 08:00Z', null, 0, 0),
  ('55241000-0000-4000-8000-000000000002', '2026-12-27', '2026-12-27 08:00Z', '2026-12-27 17:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-20', '2026-12-20 08:00Z', '2026-12-20 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-21', '2026-12-21 08:00Z', '2026-12-21 12:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-21', '2026-12-21 12:30Z', '2026-12-21 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-22', '2026-12-22 08:00Z', '2026-12-22 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-23', '2026-12-23 12:15Z', '2026-12-23 12:45Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-26', '2026-12-26 08:00Z', '2026-12-26 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-27', '2026-12-27 08:00Z', '2026-12-27 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-29', '2026-12-29 08:00Z', null, 0, 0),
  ('55241000-0000-4000-8000-000000000004', '2026-12-26', '2026-12-26 08:00Z', '2026-12-26 10:00Z', 0, 0);

-- These legacy records must have no effect on payroll.
insert into public.payroll_paid_days (day, region) values
  ('2026-12-24', 'company'),
  ('2026-12-28', 'company');

insert into public.payroll_work_rules (effective_from, lunch_start_minute, lunch_minutes) values
  ('2026-12-21', 720, 30);

do $$
declare
  hours record;
  summary jsonb;
  hourly jsonb;
  daily jsonb;
  unrated jsonb;
  individual jsonb;
begin
  begin
    insert into public.employee_wages (employee_id, pay_type, rate, effective_from) values
      ('55241000-0000-4000-8000-000000000002', 'monthly', 2300, '2027-01-31');
    raise exception 'A new monthly wage was accepted';
  exception when check_violation then
    null;
  end;

  select * into strict hours from public.get_attendance_work_hours(
    '2026-12-20', '2026-12-20', '55241000-0000-4000-8000-000000000003'
  );
  assert (hours.total_hours, hours.regular_hours, hours.overtime_hours, hours.unpaid_lunch_hours)
    = (10, 9, 1, 0), 'Periods before the first rule deduct no lunch';

  select * into strict hours from public.get_attendance_work_hours(
    '2026-12-21', '2026-12-21', '55241000-0000-4000-8000-000000000003'
  );
  assert (hours.total_hours, hours.regular_hours, hours.overtime_hours, hours.unpaid_lunch_hours)
    = (9.5, 8.5, 1, 0), 'Clocking out for lunch prevents an additional deduction';

  select * into strict hours from public.get_attendance_work_hours(
    '2026-12-22', '2026-12-22', '55241000-0000-4000-8000-000000000003'
  );
  assert (hours.total_hours, hours.regular_hours, hours.overtime_hours, hours.unpaid_lunch_hours)
    = (9.5, 8.5, 1, 0.5), 'Unpaid lunch reduces regular hours and leaves overtime intact';

  select * into strict hours from public.get_attendance_work_hours(
    '2026-12-23', '2026-12-23', '55241000-0000-4000-8000-000000000003'
  );
  assert (hours.total_hours, hours.regular_hours, hours.overtime_hours, hours.unpaid_lunch_hours)
    = (0.25, 0.25, 0, 0.25), 'Deduction uses only the portion of lunch worked';

  summary := public.get_salary_summary('2026-12-24', '2026-12-24');
  assert (summary->>'grand_total')::numeric = 0, 'A legacy closure with no employee attendance earns zero';
  summary := public.get_salary_summary('2026-12-28', '2026-12-28');
  assert (summary->>'grand_total')::numeric = 0, 'An unworked bank holiday earns zero';

  summary := public.get_salary_summary('2026-12-24', '2026-12-29');
  hourly := jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Hourly")');
  daily := jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Daily")');
  unrated := jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Unrated")');
  assert (hourly->>'total')::numeric = 214 and (hourly->>'days_present')::int = 3,
    'The two weekend shifts earn hourly pay and an open shift adds only presence';
  assert (hourly#>>'{lines,0,total}')::numeric = 100 and (hourly#>>'{lines,1,total}')::numeric = 114
    and (hourly#>>'{lines,1,overtime_rate}')::numeric = 12,
    'Overtime uses its own rate when set and falls back to the hourly rate after a rate change';
  assert (daily->>'days_present')::int = 3 and (daily->>'total')::numeric = 380,
    'A worked holiday and weekend attendance each earn daily pay, including an open shift';
  assert (daily#>>'{lines,0,days_present}')::int = 2 and (daily#>>'{lines,0,total}')::numeric = 240
    and (daily#>>'{lines,1,total}')::numeric = 140,
    'Multiple clock-ins count once and each present day uses its effective rate';
  assert not ((daily#>'{lines,0}') ?| array['month', 'working_days', 'paid_days', 'paid_non_working_days']),
    'Wage breakdowns omit calendar fields';
  assert (unrated->>'total')::numeric = 0 and (unrated->>'has_wage')::boolean = false
    and (unrated->>'unrated_days')::int = 1 and (unrated->>'unrated_hours')::numeric = 2,
    'Attendance before the first rate is visible and earns zero';
  assert jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Owner")') is null,
    'The owner is excluded even with a wage and attendance';
  assert (summary->>'grand_total')::numeric = 594, 'The grand total adds employee totals';
  individual := public.get_employee_salary_summary(
    '55241000-0000-4000-8000-000000000003', '2026-12-24', '2026-12-29'
  );
  assert individual = hourly, 'The individual report returns only the selected employee breakdown';
  assert not (individual ?| array['employees', 'grand_total']),
    'The individual report response has no roster or grand total';
  assert public.get_employee_salary_summary(
    '55241000-0000-4000-8000-000000000001', '2026-12-24', '2026-12-28'
  ) is null, 'The individual report excludes an owner’s wages';
  begin
    perform public.get_employee_salary_summary(null, '2026-12-24', '2026-12-28');
    raise exception 'The individual wages RPC accepted a missing employee ID';
  exception when invalid_parameter_value then
    null;
  end;
end;
$$;

update public.employees set is_active = false where id = '55241000-0000-4000-8000-000000000002';

do $$
declare
  summary jsonb := public.get_salary_summary('2026-12-24', '2026-12-29');
begin
  assert (select archived_on = current_date from public.employees
    where id = '55241000-0000-4000-8000-000000000002'), 'Archiving records the archive date';
  assert jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Daily")') is null,
    'An inactive employee is excluded even for a historical period';
  assert public.get_employee_salary_summary(
    '55241000-0000-4000-8000-000000000002', '2026-12-24', '2026-12-28'
  ) is null, 'The individual report excludes an inactive employee’s wages';
  assert (summary->>'grand_total')::numeric = 214, 'The grand total excludes inactive employees';
  assert exists (select 1 from public.employee_wages where employee_id = '55241000-0000-4000-8000-000000000002'),
    'Archiving retains wage rates';
  assert exists (select 1 from public.attendance where employee_id = '55241000-0000-4000-8000-000000000002'),
    'Archiving retains attendance';
end;
$$;

update public.employees set is_active = true where id = '55241000-0000-4000-8000-000000000002';

do $$
declare
  summary jsonb := public.get_salary_summary('2026-12-24', '2026-12-29');
begin
  assert (jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Daily")')->>'total')::numeric = 380,
    'Reactivation restores historical pay';
  assert (summary->>'grand_total')::numeric = 594, 'Reactivation restores the employee to the grand total';
end;
$$;

select set_config('request.jwt.claim.sub', '55241000-0000-4000-8000-000000000003', true);

do $$
begin
  assert not exists (
    select 1 from public.get_attendance_work_hours(
      '2026-12-01', '2026-12-31', '55241000-0000-4000-8000-000000000002'
    )
  ), 'An employee cannot read another employee’s work hours';
  assert not exists (select 1 from public.employee_wages), 'Employees cannot read wage history';
  begin
    insert into public.payroll_work_rules (effective_from, lunch_start_minute, lunch_minutes)
      values ('2026-12-22', 720, 30);
    raise exception 'An employee was allowed to change the lunch settings';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform public.get_salary_summary('2026-12-01', '2026-12-31');
    raise exception 'An employee was allowed to read payroll';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform public.get_employee_salary_summary('55241000-0000-4000-8000-000000000003', '2026-12-01', '2026-12-31');
    raise exception 'An employee was allowed to read their own payroll';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform public.calculate_salary_breakdowns('2026-12-01', '2026-12-31', null);
    raise exception 'An employee was allowed to call the internal calculation';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

rollback;
