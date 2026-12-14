import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { attendanceHourTotals, fetchAttendanceWorkHours } from '@/lib/attendance-hours';
import { supabase } from '@/lib/supabase';
import { loadTaskPhotoDetails } from '@/lib/task-photos';
import {
  addDaysToDateKey,
  BUSINESS_TIMEZONE,
  businessDateTimeToDate,
  formatBusinessDateKey,
  getBusinessDateKey,
  getDateKeyDayOfWeek,
  isLateArrival,
  LATE_GRACE_MINUTES,
  WORK_END_HOUR,
  WORK_START_HOUR,
} from '@/lib/work-hours';
import type {
  AttendanceReport,
  ReportAttendance,
  ReportCompletedTask,
  ReportDay,
  ReportTask,
  ReportTaskPhoto,
  ReportView,
} from '@/types/reports';
import type { EmployeeProfile } from '@/types/tasks';

export { BUSINESS_TIMEZONE, LATE_GRACE_MINUTES, WORK_END_HOUR, WORK_START_HOUR };

type ReportRange = {
  startDate: string;
  endDate: string;
  taskStart: string;
  taskEnd: string;
  label: string;
  key: string;
};

type AssignedReportTask = ReportTask & { task_photos: { id: string }[] };

export function getReportRange(view: ReportView, anchorDate: string): ReportRange {
  const today = getBusinessDateKey(new Date());
  const startDate = view === 'weekly' ? addDaysToDateKey(anchorDate, -6)
    : view === 'monthly' ? anchorDate.slice(0, 7) + '-01' : anchorDate.slice(0, 4) + '-01-01';
  const [year, month] = anchorDate.split('-').map(Number);
  const periodEnd = view === 'weekly' ? anchorDate
    : view === 'monthly' ? new Date(Date.UTC(year, month, 0, 12)).toISOString().slice(0, 10)
    : year + '-12-31';
  const endDate = periodEnd < today ? periodEnd : today;
  return {
    startDate, endDate,
    taskStart: businessDateTimeToDate(startDate, 0).toISOString(),
    taskEnd: businessDateTimeToDate(addDaysToDateKey(endDate, 1), 0).toISOString(),
    label: view === 'weekly'
      ? formatBusinessDateKey(startDate, { month: 'short', day: 'numeric' }) + ' – ' + formatBusinessDateKey(endDate, { month: 'short', day: 'numeric', year: 'numeric' })
      : formatBusinessDateKey(startDate, view === 'monthly' ? { month: 'long', year: 'numeric' } : { year: 'numeric' }),
    key: view + ':' + startDate + ':' + endDate,
  };
}

async function fetchReportData(employeeId: string, range: ReportRange, isOwner: boolean) {
  const [employeeResult, attendanceResult, tasksResult, photosResult, hoursResult, paidDaysResult] = await Promise.all([
    supabase
      .from('employees')
      .select('id, full_name, role, is_active')
      .eq('id', employeeId)
      .maybeSingle<EmployeeProfile>(),
    supabase
      .from('attendance')
      .select(`
        id,
        employee_id,
        clock_in_time,
        clock_in_lat,
        clock_in_lng,
        clock_out_time,
        clock_out_lat,
        clock_out_lng,
        date
      `)
      .eq('employee_id', employeeId)
      .gte('date', range.startDate)
      .lte('date', range.endDate)
      .order('clock_in_time', { ascending: true })
      .returns<ReportAttendance[]>(),
    supabase
      .from('tasks')
      .select('id, title, site_address, assigned_to, status, created_at, task_photos(id)')
      .eq('assigned_to', employeeId)
      .gte('created_at', range.taskStart)
      .lt('created_at', range.taskEnd)
      .order('created_at', { ascending: false })
      .returns<AssignedReportTask[]>(),
    supabase
      .from('task_photos')
      .select(`
        id, task_id, photo_url, source, uploaded_at,
        task:tasks!inner(id, title, site_address, assigned_to, status, created_at)
      `)
      .eq('task.assigned_to', employeeId)
      .eq('task.status', 'completed')
      .gte('uploaded_at', range.taskStart)
      .lt('uploaded_at', range.taskEnd)
      .order('uploaded_at', { ascending: false })
      .returns<ReportTaskPhoto[]>(),
    fetchAttendanceWorkHours(employeeId, range.startDate, range.endDate),
    supabase.rpc('get_paid_non_working_days', {
      p_start_date: range.startDate, p_end_date: range.endDate,
    }),
  ]);

  const photoDetails = await loadTaskPhotoDetails(photosResult.data ?? [], isOwner).catch(() => null);
  return { employeeResult, attendanceResult, tasksResult, photosResult, photoDetails, hoursResult, paidDaysResult };
}

function buildReport(
  employee: EmployeeProfile,
  attendance: ReportAttendance[],
  tasks: AssignedReportTask[],
  photos: ReportTaskPhoto[],
  photoDetails: Awaited<ReturnType<typeof loadTaskPhotoDetails>>,
  workDays: Awaited<ReturnType<typeof fetchAttendanceWorkHours>>['data'],
  paidDays: { day: string }[],
  range: ReportRange,
): AttendanceReport {
  const attendanceByDate = new Map<string, ReportAttendance[]>();
  const hoursByDate = new Map(workDays.map((day) => [day.work_date, day]));
  const paidDaySet = new Set(paidDays.map(({ day }) => day));

  for (const record of attendance) {
    const records = attendanceByDate.get(record.date) ?? [];
    records.push(record);
    attendanceByDate.set(record.date, records);
  }

  const days: ReportDay[] = [];
  let date = range.startDate;

  while (date <= range.endDate) {
    const records = attendanceByDate.get(date) ?? [];
    const firstRecord = records[0] ?? null;
    const lastRecord = records[records.length - 1] ?? null;
    const dayOfWeek = getDateKeyDayOfWeek(date);
    const hours = attendanceHourTotals(hoursByDate.get(date));

    days.push({
      date,
      clockInTime: firstRecord?.clock_in_time ?? null,
      clockInLocation:
        firstRecord?.clock_in_lat != null && firstRecord.clock_in_lng != null
          ? { latitude: firstRecord.clock_in_lat, longitude: firstRecord.clock_in_lng }
          : null,
      clockOutTime: lastRecord?.clock_out_time ?? null,
      clockOutLocation:
        lastRecord?.clock_out_lat != null && lastRecord.clock_out_lng != null
          ? { latitude: lastRecord.clock_out_lat, longitude: lastRecord.clock_out_lng }
          : null,
      ...hours,
      isPresent: records.length > 0,
      isLate: firstRecord ? isLateArrival(firstRecord.clock_in_time) : false,
      isWeekday: dayOfWeek >= 1 && dayOfWeek <= 5,
      isNonWorkingDay: paidDaySet.has(date),
    });

    date = addDaysToDateKey(date, 1);
  }

  const totalCompleted = tasks.filter((task) => task.status === 'completed').length;
  const photosByTask = new Map<string, ReportTaskPhoto[]>();

  for (const photo of photos) {
    const taskPhotos = photosByTask.get(photo.task_id) ?? [];
    taskPhotos.push(photo);
    photosByTask.set(photo.task_id, taskPhotos);
  }

  const completedTasks: ReportCompletedTask[] = Array.from(photosByTask, ([id, taskPhotos]) => ({
    id,
    title: taskPhotos[0].task.title,
    siteAddress: taskPhotos[0].task.site_address,
    completedAt: taskPhotos[0].uploaded_at,
    photos: taskPhotos.map((photo) => ({
      id: photo.id,
      url: photoDetails.urls.get(photo.photo_url) ?? null,
      source: photo.source,
      audit: photoDetails.audits.get(photo.id),
    })),
  }));
  for (const task of tasks) {
    if (task.status === 'completed' && task.task_photos.length === 0 && !photosByTask.has(task.id)) {
      completedTasks.push({
        id: task.id, title: task.title, siteAddress: task.site_address, completedAt: null, photos: [],
      });
    }
  }

  return {
    employee,
    periodLabel: range.label,
    startDate: range.startDate,
    endDate: range.endDate,
    daysPresent: days.filter((day) => day.isPresent).length,
    totalHours: days.reduce((total, day) => total + day.totalHours, 0),
    regularHours: days.reduce((total, day) => total + day.regularHours, 0),
    overtimeHours: days.reduce((total, day) => total + day.overtimeHours, 0),
    unpaidLunchHours: days.reduce((total, day) => total + day.unpaidLunchHours, 0),
    lateArrivalCount: days.filter((day) => day.isLate).length,
    absenceCount: days.filter((day) => day.isWeekday && !day.isPresent && !day.isNonWorkingDay).length,
    totalAssigned: tasks.length,
    totalCompleted,
    completionRate: tasks.length === 0 ? 0 : (totalCompleted / tasks.length) * 100,
    completedTasks,
    days,
  };
}

export function useAttendanceReport(employeeId: string, view: ReportView, anchorDate: string, isOwner: boolean) {
  const range = useMemo(() => getReportRange(view, anchorDate), [view, anchorDate]);
  const [report, setReport] = useState<AttendanceReport | null>(null);
  const [loadedRangeKey, setLoadedRangeKey] = useState<string | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const applyResults = useCallback(
    ({
      employeeResult,
      attendanceResult,
      tasksResult,
      photosResult,
      photoDetails,
      hoursResult,
      paidDaysResult,
    }: Awaited<ReturnType<typeof fetchReportData>>) => {
      const error =
        employeeResult.error?.message ??
        attendanceResult.error?.message ??
        tasksResult.error?.message ??
        photosResult.error?.message ??
        ((hoursResult.error || paidDaysResult.error) ? 'Unable to load work hours or the work calendar.' : null) ??
        (photoDetails ? null : 'Unable to load completion photos.') ??
        (employeeResult.data ? null : 'Employee not found.');

      setErrorMessage(error);
      setReport(
        employeeResult.data && photoDetails && !error
          ? buildReport(
              employeeResult.data,
              attendanceResult.data ?? [],
              tasksResult.data ?? [],
              photosResult.data ?? [],
              photoDetails,
              hoursResult.data,
              (paidDaysResult.data ?? []) as { day: string }[],
              range,
            )
          : null,
      );
      setLoadedRangeKey(range.key);
      setIsReloading(false);
    },
    [range],
  );

  const reload = useCallback(async () => {
    setIsReloading(true);
    setErrorMessage(null);
    applyResults(await fetchReportData(employeeId, range, isOwner));
  }, [applyResults, employeeId, isOwner, range]);

  useFocusEffect(
    useCallback(() => {
      let isCancelled = false;

      void fetchReportData(employeeId, range, isOwner).then((results) => {
        if (!isCancelled) applyResults(results);
      });

      return () => {
        isCancelled = true;
      };
    }, [applyResults, employeeId, isOwner, range]),
  );

  return {
    report,
    isLoading: isReloading || loadedRangeKey !== range.key,
    errorMessage,
    reload,
  };
}
