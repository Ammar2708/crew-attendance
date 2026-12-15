# Photo audit and wages checks

## Database setup

On a test Supabase project, apply any pending migrations in timestamp order. These are the payroll migrations in order.

1. [Photo audit and employee wages](../supabase/migrations/20261214000000_task_photo_audit_and_employee_wages.sql)
2. [Payroll work rules](../supabase/migrations/20261214010000_payroll_work_rules.sql)
3. [Active employees only in wages](../supabase/migrations/20261214020000_active_employees_only_in_wages.sql)
4. [Wages scoped to the employee report](../supabase/migrations/20261214030000_scope_report_wages_to_employee.sql)
5. [Attendance-only wages](../supabase/migrations/20261215000000_attendance_only_wages.sql)

Before step 5, check saved wage history in the Supabase SQL Editor.

```sql
select count(*) as monthly_rate_count
from public.employee_wages
where pay_type = 'monthly';
```

If the count is zero, apply step 5 and then use the updated app. A positive count means monthly history needs an owner decision first. The migration rolls back if it finds any monthly rate, including past, future-dated, and inactive-employee history. Check repeatability by executing the new migration twice on the eligible test database. Run the [SQL regression check](payroll-work-rules.sql) there after applying the migrations. Its fixtures roll back.

Use test accounts and attendance records for the app checks. Use the Android EAS build, iPhone Safari over HTTPS, and a Vercel preview to cover capture and PDF download.

## Owner and employee photo checks

1. As owner, assign a test task to an employee and one to yourself. Open **All tasks** and confirm you can open both task details.
2. As the employee, open the assigned task. Grant camera and location access and take at least two photos. Keep them in the preview for a few minutes before submitting. The task should complete once with both photos. The employee can see the pictures after reopening the task and receives no location or capture timestamp fields.
3. As owner, reopen the completed task from **All tasks**. Each photo should show a capture time close to its own shutter press, an address when the lookup succeeds, and an **Open in Maps** link for its coordinates. A clock change on the device should leave the new photo audit time tied to the server.
4. Repeat with location denied and camera allowed. The photo should save with **Location unavailable**. If GPS succeeds while address lookup is unavailable, the owner should see **Address unavailable** and retain the map link. Repeat capture with the owner account.
5. Open the employee’s weekly and monthly reports on the owner account. Download each PDF and confirm the image, capture time, and address with coordinates appear together. Verify a task assigned before the report period still appears if it was completed during the period. Open and download the same report as the employee and confirm it contains the pictures without audit details or wages.
6. Open an older completed task with a photo. The owner should see the existing timestamp labelled as legacy and **Location unavailable**. Try another employee’s task and report URLs while signed in as an employee and confirm access is denied.

## Owner wages checks

1. From **Dashboard → Wages → Wage setup**, choose an employee. Set a daily rate and a start date. Add another rate with a later date. Verify both history entries and the current rate, including a future entry that stays out of the current rate.
2. On **Salary summary**, check **This week**, **This month**, **This year**, and **Custom**. Use a range that crosses a rate change. Check one day of pay per clock-in date even when there are multiple clock-ins. A clock-in without a clock-out still counts as a present day.
3. Try hourly pay at £10 and overtime at £15. An 08:00–18:00 London shift should pay £105. With the overtime rate empty, the same shift should pay £100. An unfinished shift contributes zero regular and overtime hours.
4. Confirm **Wage setup** offers **Daily** and **Hourly**. Select a range with an unworked weekday, an unworked bank holiday, and a weekend without a shift. They should add £0. Then record a shift on a holiday and a weekend. A daily employee should earn the same rate per present day, and an hourly employee should earn the usual regular and overtime rates for time worked.
5. Verify **Wage not set** for an active employee without a rate. Confirm all owner accounts are absent from Wage setup and Salary summary, including an owner with historical wage and attendance records. Check that the grand total equals the sum of displayed employee totals.
6. As owner, download an active employee's attendance PDF. Check the days present, regular and overtime hours, rate, and **Employee total**. In Chrome DevTools, verify that downloading the PDF calls `get_employee_salary_summary` with that employee's ID. Search the downloaded PDF for **Grand total** and the other employee's name and confirm there are no matches. In Chrome's PDF viewer and print preview, read the summary, attendance, and completed-task headings. Download the same report signed in as the employee and confirm there is no payroll request or Wages section.
7. In **Dashboard → Wages → Salary summary**, choose the same dates and select **Download all-employee PDF**. Verify the PDF lists active employees and **Grand total for all employees** matches the sum of their individual totals. Set a test employee's `employees.is_active` to `false` and repeat. Verify they are excluded from Wage setup, the historical salary summary, and the all-employee PDF. Their individual attendance PDF should omit the Wages section.
8. With every test employee inactive, verify **No active employees** in Wage setup and Salary summary and a £0.00 grand total in the summary and all-employee PDF. Open **Pay settings** and confirm it is available. Set a test employee's `employees.is_active` back to `true` and reopen Wages. Confirm the same rates, historical pay, and attendance are visible again.

## Lunch and attendance report checks

1. Open **Dashboard → Wages → Pay settings**. On a fresh test project, confirm lunch is off by default and the only setting is the effective-dated lunch window.
2. Enable a 30-minute unpaid lunch from 12:00, effective today. An 08:00–18:00 London shift on or after the effective date should show 8.5 regular hours, one overtime hour, and 0.5 unpaid lunch hours. At £10 regular and £15 overtime, the shift should pay £100. A completed shift before the effective date should still pay £105.
3. Split a shift around lunch by clocking out at 12:00 and back in at 12:30. The hours already omit the break. Verify the report and PDF show zero additional lunch deduction.
4. Compare attendance screens and PDFs for an unworked weekday previously marked as a closure, an unworked weekend, and a worked weekend. The weekday should be **Absent**, the unworked weekend **Weekend**, and the worked weekend should show its usual attendance status and hours. In Chrome DevTools, verify that opening reports, Wages, and Pay settings makes no requests to `get_paid_non_working_days`, `payroll_paid_days`, or GOV.UK.

## Supabase API check as an employee

Use a test employee’s access token with the test project’s publishable key. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `EMPLOYEE_ACCESS_TOKEN` in your shell. Keep access tokens out of shared logs, reports, and screenshots. Create at least one rate through the owner account first so the test exercises an existing wage.

Run these commands in Bash or Git Bash.

```bash
curl -si "$SUPABASE_URL/rest/v1/employee_wages?select=*" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
  -H "Authorization: Bearer $EMPLOYEE_ACCESS_TOKEN"

curl -si "$SUPABASE_URL/rest/v1/employee_wages?select=*&limit=1" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
  -H "Authorization: Bearer $EMPLOYEE_ACCESS_TOKEN" \
  -H 'Accept: application/vnd.pgrst.object+json'

curl -si "$SUPABASE_URL/rest/v1/rpc/get_salary_summary" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
  -H "Authorization: Bearer $EMPLOYEE_ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"p_start_date":"2026-06-01","p_end_date":"2026-06-30"}'

curl -si "$SUPABASE_URL/rest/v1/task_photos?select=id,captured_at,latitude,address" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
  -H "Authorization: Bearer $EMPLOYEE_ACCESS_TOKEN"
```

Expect the collection wage read to return HTTP 200 with `[]`. The single-row wage read should return HTTP 406 because the employee can see zero rows. The salary RPC and photo audit column request should return HTTP 403 with a permission error. Normal photo reads with `select=id,task_id,photo_url` should still work for the employee’s tasks.
