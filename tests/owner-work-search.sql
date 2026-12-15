-- Run after the owner work search migration on an isolated database.
begin;

insert into auth.users (id) values
  ('77900000-0000-4000-8000-000000000001'),
  ('77900000-0000-4000-8000-000000000002'),
  ('77900000-0000-4000-8000-000000000003');

insert into public.employees (id, full_name, phone, role, is_active) values
  ('77900000-0000-4000-8000-000000000001', 'Work Search Owner', '000', 'owner', true),
  ('77900000-0000-4000-8000-000000000002', 'Work Search Active', '001', 'employee', true),
  ('77900000-0000-4000-8000-000000000003', 'Work Search Archived', '002', 'employee', false);

insert into public.tasks (id, title, site_address, assigned_to, assigned_by, status, area, project_name, created_at)
values
  ('77900000-0000-4000-8000-000000000010', 'Archived fixture', '10 Church Lane',
    '77900000-0000-4000-8000-000000000003', '77900000-0000-4000-8000-000000000001',
    'completed', 'Fixture Church Lane', 'Fixture North Roof', '2026-07-01 10:00Z'),
  ('77900000-0000-4000-8000-000000000011', 'Old task with no labels', '11 Church Lane',
    '77900000-0000-4000-8000-000000000002', '77900000-0000-4000-8000-000000000001',
    'pending', null, null, '2026-07-02 10:00Z');

insert into public.task_photos (
  id, task_id, photo_url, source, uploaded_at, captured_at, latitude, longitude, address, location_status, server_timestamp
) values
  ('77900000-0000-4000-8000-000000000020', '77900000-0000-4000-8000-000000000010',
    'test/photo-1.jpg', 'camera', '2026-07-03 23:30Z', '2026-07-03 23:25Z',
    51.5, -0.1, '10 Church Lane', 'available', true),
  ('77900000-0000-4000-8000-000000000021', '77900000-0000-4000-8000-000000000010',
    'test/photo-2.jpg', 'camera', '2026-07-04 10:00Z', '2026-07-04 09:59Z',
    51.5, -0.1, '10 Church Lane', 'available', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', '77900000-0000-4000-8000-000000000001', true);

do $owner$
declare
  result jsonb;
  suggestions text[];
begin
  perform public.assign_work_tasks(
    array['77900000-0000-4000-8000-000000000002'::uuid], 'Active fixture', '12 High St',
    51.5, -0.1, null, ' Fixture Church Lane ', 'Fixture Exterior %', 'Internal fixture note'
  );

  result := public.search_owner_work('cHurCH', p_area => 'fixture church lane');
  assert (result->>'task_count')::int = 2 and (result->>'photo_count')::int = 2,
    'Partial case-insensitive search includes tasks and photos from archived employees';
  assert jsonb_path_exists(result, '$.tasks[*] ? (@.employee_name == "Work Search Archived")');
  assert jsonb_path_exists(result, '$.tasks[*] ? (@.notes == "Internal fixture note")');

  result := public.search_owner_work('ROOF', p_project => 'fixture north roof',
    p_start => '2026-07-04', p_end => '2026-07-04', p_snapshot => '2026-07-04 00:00Z');
  assert (result->>'task_count')::int = 1 and (result->>'photo_count')::int = 1,
    'Date filters follow London completion time and the snapshot excludes later uploads';

  result := public.search_owner_work('%', p_employee => '77900000-0000-4000-8000-000000000002');
  assert (result->>'task_count')::int = 1 and result#>>'{tasks,0,project_name}' = 'Fixture Exterior %',
    'Search treats percent as a literal and combines employee and text filters';
  assert not ((result#>'{tasks,0}') ?| array['rate', 'wages', 'salary']);

  select array_agg(v.value) into suggestions from public.get_task_work_values('area', 'fixture church') v;
  assert suggestions = array['Fixture Church Lane'], 'Previously used labels are deduplicated';
  assert exists (select 1 from public.get_task_photo_audit(array['77900000-0000-4000-8000-000000000020'::uuid])
    where address = '10 Church Lane' and server_timestamp);

  insert into public.tasks (title, site_address, assigned_to, assigned_by, status, project_name)
  select 'Pagination fixture ' || n, 'High St',
    '77900000-0000-4000-8000-000000000002', '77900000-0000-4000-8000-000000000001',
    'pending', 'Pagination fixture' from generate_series(1, 13) n;
  result := public.search_owner_work('Pagination fixture');
  assert (result->>'task_count')::int = 13 and jsonb_array_length(result->'tasks') = 12;
  result := public.search_owner_work('Pagination fixture', p_snapshot => (result->>'snapshot')::timestamptz, p_offset => 12);
  assert jsonb_array_length(result->'tasks') = 1, 'Task pages include all matches';

  begin
    perform public.assign_work_tasks(array[
      '77900000-0000-4000-8000-000000000002'::uuid, '77900000-0000-4000-8000-000000000003'::uuid
    ], 'Invalid mixed assignment', 'High St', 51.5, -0.1, null, null, null, 'Never saved');
    raise exception 'An inactive employee could be selected for assignment';
  exception when invalid_parameter_value then
    null;
  end;
  assert not exists (select 1 from public.tasks where title = 'Invalid mixed assignment'),
    'An invalid bulk assignment rolls back every task';
end;
$owner$;

select set_config('request.jwt.claim.sub', '77900000-0000-4000-8000-000000000002', true);

do $employee$
begin
  assert exists (select 1 from public.tasks where title = 'Active fixture'
    and area = 'Fixture Church Lane' and project_name = 'Fixture Exterior %');
  assert exists (select 1 from public.tasks where title = 'Old task with no labels' and area is null and project_name is null);
  assert not exists (select 1 from public.tasks where id = '77900000-0000-4000-8000-000000000010');
  begin
    perform public.search_owner_work('church');
    raise exception 'An employee could use work search';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.get_task_work_values('area');
    raise exception 'An employee could read suggestions';
  exception when insufficient_privilege then null;
  end;
  begin
    perform notes from public.task_work_notes;
    raise exception 'An employee could read owner notes';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.tasks set area = 'Changed by employee' where title = 'Active fixture';
    raise exception 'An employee could edit owner labels';
  exception when insufficient_privilege then null;
  end;
end;
$employee$;

rollback;
