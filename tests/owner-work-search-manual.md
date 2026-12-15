# Owner work search checks

Apply [the work search migration](../supabase/migrations/20261215010000_owner_work_search.sql) to a test project after the [task location migration](../supabase/migrations/20261005000000_add_task_location.sql) and the [photo audit migration](../supabase/migrations/20261214000000_task_photo_audit_and_employee_wages.sql). With the normal timestamped rollout, the [attendance-only wages migration](../supabase/migrations/20261215000000_attendance_only_wages.sql) comes immediately before work search. Work search has no database dependency on the attendance-only wages migration.

Rerun the work search migration once to check repeatability. Then run [the SQL checks](owner-work-search.sql) on the test database. The fixtures roll back. Use a fresh Android development build so it contains the image manipulator used by export.

## Assignment and access

1. As the owner, assign an existing employee a task for **Church Lane** and **Roof repairs** with an owner note. Open **Assign task** again and choose both values from the previous-value dropdowns. Check that typing part of a value finds it and typing a new value lets you save it.
2. Assign another task with both labels and notes empty. Open it and a task created before the migration. Check that each still opens and shows its usual task details.
3. Open the labelled task as the owner and as its assigned employee. Both should see the area and project. The employee should be able to complete the task with photos. Check that owner notes stay private, another employee cannot open this task, and an employee who opens `/work-search` is redirected.

## Search and photos

1. Open **Dashboard → Search work** as owner. Search for `church`, then `ROOF`. Each should find the same task through a different field. Try a search with no matches and then an empty search to browse all work.
2. Apply an area, project, employee and date range together. Check that the task and photo counts cover the full result. Confirm the date range includes both endpoints in London time. A completed task with photos uses its latest photo upload time. A task without completion photos uses its assignment time. Include a task assigned before the selected range and completed during it.
3. Archive an employee who has completed a task. Confirm their name disappears from the employee picker. Search without an employee filter and verify their task and photos still appear.
4. Expand a task with at least seven photos. Check that its thumbnails load on demand, the next photo page shows the remaining photos, and tapping a thumbnail opens the full image. Verify that capture time, address and **Open in Maps** agree with task detail. Try a legacy photo or a photo captured without location.

## PDF on web and Android

1. Run a filtered search with at least 13 matching tasks or 13 matching photos. Navigate to a later task page and select **Download PDF**. Download each numbered part. Verify that the parts together include the complete search, starting from the first result, with every matched photo embedded once. A task spanning parts should be labelled as continued.
2. Check the heading for the applied search text and filters, date range and totals. Check task employee, dates, notes and status, and confirm each embedded photo has its capture time and address. Open a PDF map link. Confirm the searches and PDFs contain no wages.
3. On Android, use the share sheet to save each PDF and open it in a PDF viewer. On web, open the downloaded PDFs in the browser. If a stored photo is deliberately unavailable in the test project, check that the export preserves its entry and reports the unavailable image.
