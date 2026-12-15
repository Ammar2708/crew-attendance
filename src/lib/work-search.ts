import { supabase } from '@/lib/supabase';
import { taskMediaKind, type TaskMediaKind } from '@/lib/task-media';
import { loadTaskPhotoDetails, type PhotoAudit, type SavedTaskPhoto } from '@/lib/task-photos';
import { BUSINESS_TIMEZONE } from '@/lib/work-hours';

export type WorkField = 'area' | 'project';

export type WorkFilters = {
  query: string;
  area: string;
  project: string;
  start: string;
  end: string;
  employeeId: string;
};

export type WorkTask = {
  id: string;
  title: string;
  site_address: string;
  area: string | null;
  project_name: string | null;
  status: string;
  employee_name: string;
  created_at: string;
  completed_at: string | null;
  due_date: string | null;
  notes: string | null;
  photo_count: number;
};

export type WorkSearchPage = {
  snapshot: string;
  task_count: number | null;
  photo_count: number | null;
  tasks: WorkTask[];
};

export type WorkPhoto = {
  id: string;
  kind: TaskMediaKind;
  url?: string;
  audit?: PhotoAudit;
};

export const WORK_PAGE_SIZE = 12;

const workTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: BUSINESS_TIMEZONE, day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatWorkTime(timestamp: string) {
  return workTime.format(new Date(timestamp));
}

export async function getWorkValues(field: WorkField, input: string) {
  const { data, error } = await supabase.rpc('get_task_work_values', { p_field: field, p_query: input });
  if (error) throw error;
  return (data as { value: string }[]).map(({ value }) => value);
}

export async function searchWork(filters: WorkFilters, offset = 0, snapshot: string | null = null) {
  const { data, error } = await supabase.rpc('search_owner_work', {
    p_query: filters.query,
    p_area: filters.area,
    p_project: filters.project,
    p_start: filters.start || null,
    p_end: filters.end || null,
    p_employee: filters.employeeId || null,
    p_offset: offset,
    p_snapshot: snapshot,
  });
  if (error || !data) throw new Error('Unable to load work records. Try again.');
  return data as WorkSearchPage;
}

export async function getWorkPhotos(taskId: string, snapshot: string, offset: number, limit: number): Promise<WorkPhoto[]> {
  const { data, error } = await supabase.from('task_photos')
    .select('id, photo_url, source')
    .eq('task_id', taskId)
    .lte('uploaded_at', snapshot)
    .order('uploaded_at').order('id')
    .range(offset, offset + limit - 1)
    .returns<SavedTaskPhoto[]>();
  if (error) throw error;
  const { urls, audits } = await loadTaskPhotoDetails(data, true);
  return data.map((photo) => ({
    id: photo.id, url: urls.get(photo.photo_url), audit: audits.get(photo.id), kind: taskMediaKind(photo.photo_url),
  }));
}
