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
  ('55241000-0000-4000-8000-000000000002', 'Fixture Monthly', '000', 'employee'),
  ('55241000-0000-4000-8000-000000000003', 'Fixture Hourly', '000', 'employee'),
  ('55241000-0000-4000-8000-000000000004', 'Fixture Daily', '000', 'employee');

set local role authenticated;
select set_config('request.jwt.claim.sub', '55241000-0000-4000-8000-000000000001', true);

insert into public.employee_wages (employee_id, pay_type, rate, overtime_rate, effective_from) values
  ('55241000-0000-4000-8000-000000000001', 'daily', 999, null, '2026-12-01'),
  ('55241000-0000-4000-8000-000000000002', 'monthly', 2300, null, '2026-12-01'),
  ('55241000-0000-4000-8000-000000000003', 'hourly', 10, 15, '2026-12-01'),
  ('55241000-0000-4000-8000-000000000004', 'daily', 110, null, '2026-12-01');

insert into public.attendance (employee_id, date, clock_in_time, clock_out_time, clock_in_lat, clock_in_lng)
select '55241000-0000-4000-8000-000000000002', d.day::date,
  d.day + interval '8 hours', d.day + interval '17 hours', 0, 0
from generate_series('2026-12-01'::timestamptz, '2026-12-31'::timestamptz, interval '1 day') d(day)
where extract(isodow from d.day) between 1 and 5
  and d.day::date not in ('2026-12-24', '2026-12-28');

insert into public.attendance (employee_id, date, clock_in_time, clock_out_time, clock_in_lat, clock_in_lng) values
  ('55241000-0000-4000-8000-000000000001', '2026-12-24', '2026-12-24 08:00Z', '2026-12-24 17:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000002', '2026-12-26', '2026-12-26 08:00Z', '2026-12-26 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-20', '2026-12-20 08:00Z', '2026-12-20 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-21', '2026-12-21 08:00Z', '2026-12-21 12:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-21', '2026-12-21 12:30Z', '2026-12-21 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-22', '2026-12-22 08:00Z', '2026-12-22 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-23', '2026-12-23 12:15Z', '2026-12-23 12:45Z', 0, 0),
  ('55241000-0000-4000-8000-000000000003', '2026-12-26', '2026-12-26 08:00Z', '2026-12-26 18:00Z', 0, 0),
  ('55241000-0000-4000-8000-000000000004', '2026-12-26', '2026-12-26 08:00Z', null, 0, 0);

insert into public.payroll_paid_days (day, region) values
  ('2026-12-24', 'company'),
  ('2026-12-28', 'company');

insert into public.payroll_work_rules (effective_from, bank_holiday_region, lunch_start_minute, lunch_minutes) values
  ('2026-12-21', 'england-and-wales', 720, 30),
  ('2027-01-01', 'scotland', null, 0);

do $$
declare
  hours record;
  summary jsonb;
  monthly jsonb;
  hourly jsonb;
  daily jsonb;
  individual jsonb;
begin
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

  summary := public.get_salary_summary('2026-12-01', '2026-12-31');
  monthly := jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Monthly")');
  assert (monthly->>'total')::numeric = 2300, 'Paid weekdays preserve full monthly salary';
  assert (monthly#>>'{lines,0,working_days}')::int = 23, 'Every weekday stays in the divisor';
  assert (monthly#>>'{lines,0,paid_days}')::int = 23, 'Weekend shifts add no monthly pay';
  assert (monthly#>>'{lines,0,paid_non_working_days}')::int = 2,
    'A worked holiday and a holiday also marked as a closure each contribute only one paid day';
  assert (monthly->>'days_present')::int = 22, 'Weekend attendance still counts as presence';

  summary := public.get_salary_summary('2026-12-24', '2026-12-28');
  monthly := jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Monthly")');
  hourly := jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Hourly")');
  daily := jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Daily")');
  assert (monthly->>'total')::numeric = 300, 'Partial periods credit paid weekdays against the full month';
  assert (hourly->>'total')::numeric = 100, 'Weekend hourly wages use the usual hourly and overtime rates';
  assert (daily->>'total')::numeric = 110, 'Weekend daily wages use the usual daily rate';
  assert jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Owner")') is null,
    'The owner is excluded even with a wage and attendance';
  assert (summary->>'grand_total')::numeric = 510, 'The grand total includes only active employees';
  individual := public.get_employee_salary_summary(
    '55241000-0000-4000-8000-000000000003', '2026-12-24', '2026-12-28'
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

  assert exists (select 1 from public.get_paid_non_working_days('2027-01-04', '2027-01-04')),
    'The effective regional setting includes Scotland’s substitute bank holiday';
  assert (select count(*) from public.payroll_paid_days where region <> 'company') >= 253,
    'The migration includes the published regional bank holidays';
end;
$$;

update public.employees set is_active = false where id = '55241000-0000-4000-8000-000000000002';

do $$
declare
  summary jsonb := public.get_salary_summary('2026-12-24', '2026-12-28');
begin
  assert (select archived_on = current_date from public.employees
    where id = '55241000-0000-4000-8000-000000000002'), 'Archiving records the last eligible calendar day';
  assert jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Monthly")') is null,
    'An inactive employee is excluded even for a historical period';
  assert public.get_employee_salary_summary(
    '55241000-0000-4000-8000-000000000002', '2026-12-24', '2026-12-28'
  ) is null, 'The individual report excludes an inactive employee’s wages';
  assert (summary->>'grand_total')::numeric = 210, 'The grand total excludes inactive employees';
  assert exists (select 1 from public.employee_wages where employee_id = '55241000-0000-4000-8000-000000000002'),
    'Archiving retains wage rates';
  assert exists (select 1 from public.attendance where employee_id = '55241000-0000-4000-8000-000000000002'),
    'Archiving retains attendance';
end;
$$;

update public.employees set is_active = true where id = '55241000-0000-4000-8000-000000000002';

do $$
declare
  summary jsonb := public.get_salary_summary('2026-12-24', '2026-12-28');
begin
  assert (jsonb_path_query_first(summary, '$.employees[*] ? (@.full_name == "Fixture Monthly")')->>'total')::numeric = 300,
    'Reactivation restores historical pay';
  assert (summary->>'grand_total')::numeric = 510, 'Reactivation restores the employee to the grand total';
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
  begin
    insert into public.payroll_paid_days (day, region) values ('2026-12-23', 'company');
    raise exception 'An employee was allowed to add a paid day';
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
