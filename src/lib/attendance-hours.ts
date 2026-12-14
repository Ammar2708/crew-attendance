import { supabase } from '@/lib/supabase';

type AttendanceWorkDay = {
  work_date: string;
  total_hours: number;
  regular_hours: number;
  overtime_hours: number;
  unpaid_lunch_hours: number;
};

export async function fetchAttendanceWorkHours(employeeId: string, start: string, end = start) {
  const { data, error } = await supabase.rpc('get_attendance_work_hours', {
    p_employee_id: employeeId, p_start_date: start, p_end_date: end,
  });
  return { data: (data ?? []) as AttendanceWorkDay[], error };
}

export function attendanceHourTotals(day?: AttendanceWorkDay) {
  return {
    totalHours: day?.total_hours ?? 0,
    regularHours: day?.regular_hours ?? 0,
    overtimeHours: day?.overtime_hours ?? 0,
    unpaidLunchHours: day?.unpaid_lunch_hours ?? 0,
  };
}
