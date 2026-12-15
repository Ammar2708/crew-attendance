import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { getBusinessDateKey } from '@/lib/work-hours';
import { supabase } from '@/lib/supabase';
import type { ClockedInEmployeeLocation, EmployeeProfile, Task, TaskDetail } from '@/types/tasks';

const TASK_FIELDS =
  'id, title, site_address, assigned_to, assigned_by, status, due_date, created_at';



function fetchEmployeeTasks(userId: string) {
  return supabase
    .from('tasks')
    .select(TASK_FIELDS)
    .eq('assigned_to', userId)
    .order('due_date', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
    .returns<Task[]>();
}

export function useEmployeeTasks(userId: string) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    const { data, error } = await fetchEmployeeTasks(userId);
    setTasks(data ?? []);
    setErrorMessage(error?.message ?? null);
    setIsLoading(false);
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      let isCancelled = false;

      void fetchEmployeeTasks(userId).then(({ data, error }) => {
        if (isCancelled) return;
        setTasks(data ?? []);
        setErrorMessage(error?.message ?? null);
        setIsLoading(false);
      });

      return () => {
        isCancelled = true;
      };
    }, [userId]),
  );

  return { tasks, isLoading, errorMessage, reload };
}

async function fetchTask(taskId: string, userId: string, isOwner: boolean) {
  const selectTask = (fields: string) => {
    const query = supabase.from('tasks').select(fields).eq('id', taskId);
    return isOwner ? query : query.eq('assigned_to', userId);
  };

  const result = await selectTask(`${TASK_FIELDS}, area, project_name`).maybeSingle<TaskDetail>();
  if (result.error?.code !== '42703') return result;

  // The work-search migration adds the optional labels.
  const { data, error } = await selectTask(TASK_FIELDS).maybeSingle<Task>();
  return { data: data ? { ...data, area: null, project_name: null } : null, error };
}

export function useTask(taskId: string, userId: string, isOwner: boolean) {
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;

    void fetchTask(taskId, userId, isOwner).then(({ data, error }) => {
      if (isCancelled) return;
      setTask(data);
      setErrorMessage(error?.message ?? (data ? null : 'Task not found.'));
      setIsLoading(false);
    });

    return () => {
      isCancelled = true;
    };
  }, [isOwner, taskId, userId]);

  const markCompleted = useCallback(() => {
    setTask((current) => (current ? { ...current, status: 'completed' } : current));
  }, []);

  return { task, isLoading, errorMessage, markCompleted };
}

function fetchOwnerData() {
  return Promise.all([
    supabase
      .from('employees')
      .select('id, full_name, role, is_active')
      .in('role', ['employee', 'owner'])
      .eq('is_active', true)
      .order('full_name')
      .returns<EmployeeProfile[]>(),
    supabase.from('tasks').select(TASK_FIELDS).order('created_at', { ascending: false }).returns<Task[]>(),
    supabase
      .from('attendance')
      .select('employee_id, clock_in_time, clock_in_lat, clock_in_lng')
      .eq('date', getBusinessDateKey(new Date()))
      .is('clock_out_time', null)
      .order('clock_in_time', { ascending: false })
      .returns<ClockedInEmployeeLocation[]>(),
  ]);
}

export function useOwnerTasks() {
  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [clockedInLocations, setClockedInLocations] = useState<ClockedInEmployeeLocation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const applyResults = useCallback(
    ([employeesResult, tasksResult, attendanceResult]: Awaited<ReturnType<typeof fetchOwnerData>>) => {
      setEmployees(employeesResult.data ?? []);
      setTasks(tasksResult.data ?? []);
      const latestLocations = new Map<string, ClockedInEmployeeLocation>();
      for (const record of attendanceResult.data ?? []) {
        if (!latestLocations.has(record.employee_id)) {
          latestLocations.set(record.employee_id, record);
        }
      }
      setClockedInLocations([...latestLocations.values()]);
      setErrorMessage(
        employeesResult.error?.message ??
          tasksResult.error?.message ??
          attendanceResult.error?.message ??
          null,
      );
      setIsLoading(false);
    },
    [],
  );

  const reload = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    applyResults(await fetchOwnerData());
  }, [applyResults]);

  useFocusEffect(
    useCallback(() => {
      let isCancelled = false;

      void fetchOwnerData().then((results) => {
        if (!isCancelled) applyResults(results);
      });

      return () => {
        isCancelled = true;
      };
    }, [applyResults]),
  );

  return { employees, tasks, clockedInLocations, isLoading, errorMessage, reload };
}
