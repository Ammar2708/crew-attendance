import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { isDateKey } from '@/components/date-field';
import { EmployeePicker } from '@/components/employee-picker';
import { StatusStamp, ledgerControls } from '@/components/site-ledger-ui';
import { TaskPhotoAudit } from '@/components/task-photo-audit';
import { TaskVideoPreview } from '@/components/task-video-preview';
import { WorkLabelField } from '@/components/work-label-field';
import { Fonts, Layout, Palette } from '@/constants/theme';
import { supabase } from '@/lib/supabase';
import {
  WORK_PAGE_SIZE, formatWorkTime, getWorkPhotos, searchWork,
  type WorkFilters, type WorkPhoto, type WorkTask,
} from '@/lib/work-search';
import type { WorkExportPosition } from '@/lib/work-search-export';
import type { EmployeeProfile } from '@/types/tasks';

const PHOTO_PAGE_SIZE = 6;
const emptyFilters: WorkFilters = { query: '', area: '', project: '', start: '', end: '', employeeId: '' };
const firstExportPart: WorkExportPosition = { taskOffset: 0, photoOffset: 0, part: 1 };

type SearchResult = {
  filters: WorkFilters;
  employeeName: string;
  snapshot: string;
  taskCount: number;
  photoCount: number;
  offset: number;
  tasks: WorkTask[];
};

function Button({ label, onPress, disabled = false, primary = false }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
      style={({ pressed }) => [styles.button, primary && styles.primary, (pressed || disabled) && styles.dim]}>
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

function WorkPhotoCard({ photo, number }: { photo: WorkPhoto; number: number }) {
  const [unavailable, setUnavailable] = useState(false);
  const url = photo.url;
  return (
    <View style={styles.photo}>
      {url && photo.kind === 'video' ? <TaskVideoPreview uri={url} label={`Play video ${number}`} />
        : url && !unavailable ? (
        <Pressable accessibilityRole="link" accessibilityLabel={`Open full photo ${number}`}
          onPress={() => void Linking.openURL(url).catch(() => setUnavailable(true))}>
          <Image source={url} contentFit="contain" cachePolicy="memory" loading="lazy"
            accessibilityLabel={`Photo ${number}`} style={styles.thumbnail}
            onError={() => setUnavailable(true)} />
        </Pressable>
      ) : <Text style={styles.copy}>{`${photo.kind === 'video' ? 'Video' : 'Photo'} ${number} unavailable`}</Text>}
      {photo.audit ? <TaskPhotoAudit audit={photo.audit} /> : <Text style={styles.copy}>Capture details unavailable</Text>}
    </View>
  );
}

function WorkPhotoPage({ task, snapshot, offset }: { task: WorkTask; snapshot: string; offset: number }) {
  const [photos, setPhotos] = useState<WorkPhoto[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void getWorkPhotos(task.id, snapshot, offset, PHOTO_PAGE_SIZE).then((entries) => {
      if (current) setPhotos(entries);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [attempt, offset, snapshot, task.id]);

  if (failed) return (
    <View style={styles.section}>
      <Text accessibilityRole="alert" style={styles.error}>Unable to load these attachments.</Text>
      <Button label="Retry attachments" onPress={() => { setFailed(false); setAttempt(attempt + 1); }} />
    </View>
  );
  if (!photos) return <ActivityIndicator color={Palette.safety} />;
  if (photos.length === 0) return <Text style={styles.copy}>This page is empty. Run the search again.</Text>;
  return (
    <View style={styles.photoGrid}>
      {photos.map((photo, index) => (
        <WorkPhotoCard key={photo.id} photo={photo} number={offset + index + 1} />
      ))}
    </View>
  );
}

function WorkPhotos({ task, snapshot }: { task: WorkTask; snapshot: string }) {
  const [offset, setOffset] = useState(0);
  return (
    <View style={styles.section}>
      <WorkPhotoPage key={offset} task={task} snapshot={snapshot} offset={offset} />
      {task.photo_count > PHOTO_PAGE_SIZE ? (
        <View style={styles.actions}>
          <Button label="Previous attachments" disabled={offset === 0} onPress={() => setOffset(offset - PHOTO_PAGE_SIZE)} />
          <Button label="Next attachments" disabled={offset + PHOTO_PAGE_SIZE >= task.photo_count}
            onPress={() => setOffset(offset + PHOTO_PAGE_SIZE)} />
          <Text style={styles.copy}>
            {`${offset + 1}–${Math.min(offset + PHOTO_PAGE_SIZE, task.photo_count)} of ${task.photo_count}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function WorkResultCard({ task, snapshot, expanded, toggle }: {
  task: WorkTask;
  snapshot: string;
  expanded: boolean;
  toggle: () => void;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.taskHeader}>
        <Text style={styles.taskTitle}>{task.title}</Text>
        <StatusStamp tone={task.status === 'completed' ? 'positive' : 'warning'}>{task.status}</StatusStamp>
      </View>
      <Text style={styles.label}>{task.employee_name}</Text>
      <Text style={styles.copy}>{task.site_address}</Text>
      {task.area ? <Text style={styles.copy}>{`Area / Site: ${task.area}`}</Text> : null}
      {task.project_name ? <Text style={styles.copy}>{`Project: ${task.project_name}`}</Text> : null}
      <Text style={styles.copy}>{`Assigned ${formatWorkTime(task.created_at)}`}</Text>
      {task.completed_at ? <Text style={styles.copy}>{`Completed ${formatWorkTime(task.completed_at)}`}</Text> : null}
      {task.due_date ? <Text style={styles.copy}>{`Due ${task.due_date}`}</Text> : null}
      {task.notes ? <Text style={styles.notes}>{`Notes: ${task.notes}`}</Text> : null}
      {task.photo_count > 0 ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.button} onPress={toggle}>
          <Text style={styles.label}>
            {`${expanded ? 'Hide' : 'Show'} ${task.photo_count} ${task.photo_count === 1 ? 'attachment' : 'attachments'}`}
          </Text>
        </Pressable>
      ) : <Text style={styles.copy}>No attachments</Text>}
      {expanded ? <WorkPhotos task={task} snapshot={snapshot} /> : null}
    </View>
  );
}

export function OwnerWorkSearchScreen() {
  const [filters, setFilters] = useState(emptyFilters);
  const [employees, setEmployees] = useState<EmployeeProfile[]>();
  const [employeeError, setEmployeeError] = useState(false);
  const [result, setResult] = useState<SearchResult>();
  const [expandedTask, setExpandedTask] = useState<string>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportPosition, setExportPosition] = useState<WorkExportPosition>(firstExportPart);
  const [exportMessage, setExportMessage] = useState('');
  const [exportError, setExportError] = useState('');

  const loadEmployees = useCallback(async () => {
    const { data, error } = await supabase.from('employees').select('id, full_name, role, is_active')
      .eq('role', 'employee').eq('is_active', true).order('full_name')
      .returns<EmployeeProfile[]>();
    setEmployeeError(Boolean(error));
    if (data) setEmployees(data);
  }, []);

  useFocusEffect(useCallback(() => { void loadEmployees(); }, [loadEmployees]));

  function changeFilter(name: keyof WorkFilters, value: string) {
    setFilters((current) => ({ ...current, [name]: value }));
  }

  async function submitSearch() {
    const [start, end] = [filters.start.trim(), filters.end.trim()];
    if ((start && !isDateKey(start)) || (end && !isDateKey(end)) || (start && end && start > end)) {
      setSearchError('Enter a valid date range in YYYY-MM-DD format.');
      return;
    }
    const applied = { ...filters, start, end, query: filters.query.trim(), area: filters.area.trim(), project: filters.project.trim() };
    setSearching(true);
    setSearchError('');
    setExportMessage('');
    setExportError('');
    setExportPosition(firstExportPart);
    setExpandedTask(undefined);
    setResult(undefined);
    try {
      const page = await searchWork(applied);
      setResult({
        filters: applied,
        employeeName: employees?.find((employee) => employee.id === applied.employeeId)?.full_name ?? '',
        snapshot: page.snapshot, taskCount: page.task_count ?? 0, photoCount: page.photo_count ?? 0,
        offset: 0, tasks: page.tasks,
      });
    } catch {
      setSearchError('Unable to search work records. Try again.');
    } finally {
      setSearching(false);
    }
  }

  async function changePage(offset: number) {
    if (!result) return;
    setSearching(true);
    setSearchError('');
    try {
      const page = await searchWork(result.filters, offset, result.snapshot);
      setExpandedTask(undefined);
      setResult({ ...result, offset, tasks: page.tasks });
    } catch {
      setSearchError('Unable to load this page. Try again.');
    } finally {
      setSearching(false);
    }
  }

  async function exportPdf() {
    if (!result) return;
    setExporting(true);
    setExportError('');
    setExportMessage('');
    try {
      const { downloadWorkSearchPart } = await import('@/lib/work-search-export');
      const { next, unavailableImages } = await downloadWorkSearchPart({ ...result, position: exportPosition });
      const missing = unavailableImages ? ` ${unavailableImages} image(s) could not be embedded. Their entries are included.` : '';
      setExportPosition(next ?? firstExportPart);
      setExportMessage(next
        ? `Part ${exportPosition.part} prepared. Download the next part to continue.${missing}`
        : `PDF export complete.${missing}`);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Unable to create the PDF. Try again.');
    } finally {
      setExporting(false);
    }
  }

  const busy = searching || exporting;

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" onPress={() => router.canGoBack() ? router.back() : router.replace('/dashboard')}>
          <Text style={styles.label}>‹ Back</Text>
        </Pressable>
        <Text style={styles.title}>Search work</Text>
        <View style={styles.spacer} />
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.label}>Area or project search</Text>
          <TextInput accessibilityLabel="Area or project search" placeholder="Search by area or project"
            placeholderTextColor={Palette.steel} value={filters.query} maxLength={120}
            onChangeText={(value) => changeFilter('query', value)} returnKeyType="search"
            onSubmitEditing={() => { if (!busy) void submitSearch(); }} style={styles.input} />
          <WorkLabelField label="Area filter" field="area" value={filters.area}
            onChange={(value) => changeFilter('area', value)} />
          <WorkLabelField label="Project filter" field="project" value={filters.project}
            onChange={(value) => changeFilter('project', value)} />
          <View style={styles.actions}>
            <View style={styles.dateField}>
              <Text style={styles.label}>From work date</Text>
              <TextInput accessibilityLabel="From work date" placeholder="YYYY-MM-DD"
                placeholderTextColor={Palette.steel} autoCapitalize="none" maxLength={10}
                value={filters.start} onChangeText={(value) => changeFilter('start', value)} style={styles.input} />
            </View>
            <View style={styles.dateField}>
              <Text style={styles.label}>Through work date</Text>
              <TextInput accessibilityLabel="Through work date" placeholder="YYYY-MM-DD"
                placeholderTextColor={Palette.steel} autoCapitalize="none" maxLength={10}
                value={filters.end} onChangeText={(value) => changeFilter('end', value)} style={styles.input} />
            </View>
          </View>
          <Text style={styles.copy}>Work dates use London time. They reflect completion when attachments are submitted, or assignment otherwise.</Text>
          <Text style={styles.label}>Employee filter</Text>
          {employeeError ? (
            <View style={styles.actions}>
              <Text accessibilityRole="alert" style={styles.error}>Unable to load active employees.</Text>
              <Button label="Retry employees" onPress={() => void loadEmployees()} />
            </View>
          ) : employees ? (
            <EmployeePicker employees={employees} value={filters.employeeId ? [filters.employeeId] : []}
              onChange={(selection) => changeFilter('employeeId', selection[0] ?? '')} singleSelect />
          ) : <ActivityIndicator color={Palette.safety} />}
          {filters.employeeId ? <Button label="Clear employee filter" onPress={() => changeFilter('employeeId', '')} /> : null}
          <View style={styles.actions}>
            <Button primary label={searching ? 'Searching…' : 'Search'} disabled={busy} onPress={() => void submitSearch()} />
            <Button label="Clear fields" disabled={busy} onPress={() => { setFilters(emptyFilters); setSearchError(''); }} />
          </View>
        </View>

        {searchError ? <Text accessibilityRole="alert" style={styles.error}>{searchError}</Text> : null}
        {searching && !result ? <ActivityIndicator color={Palette.safety} /> : null}
        {result ? (
          <View style={styles.section}>
            <Text accessibilityLiveRegion="polite" style={styles.title}>
              {`${result.taskCount} ${result.taskCount === 1 ? 'task' : 'tasks'} · ${result.photoCount} ${result.photoCount === 1 ? 'attachment' : 'attachments'}`}
            </Text>
            {result.taskCount === 0 ? <Text style={styles.copy}>No work matches these filters.</Text> : (
              <>
                <View style={styles.actions}>
                  <Button primary disabled={busy} onPress={() => void exportPdf()}
                    label={exporting ? 'Preparing PDF…' : exportPosition.part === 1 ? 'Download PDF' : `Download PDF part ${exportPosition.part}`} />
                  {exportPosition.part > 1 ? (
                    <Button label="Restart PDF export" disabled={busy}
                      onPress={() => { setExportPosition(firstExportPart); setExportMessage(''); setExportError(''); }} />
                  ) : null}
                </View>
                {exportError ? <Text accessibilityRole="alert" style={styles.error}>{exportError}</Text> : null}
                {exportMessage ? <Text accessibilityLiveRegion="polite" style={styles.copy}>{exportMessage}</Text> : null}
                {result.tasks.map((task) => (
                  <WorkResultCard key={task.id} task={task} snapshot={result.snapshot} expanded={expandedTask === task.id}
                    toggle={() => setExpandedTask(expandedTask === task.id ? undefined : task.id)} />
                ))}
                {result.taskCount > WORK_PAGE_SIZE ? (
                  <View style={styles.actions}>
                    <Button label="Previous tasks" disabled={busy || result.offset === 0}
                      onPress={() => void changePage(result.offset - WORK_PAGE_SIZE)} />
                    <Button label="Next tasks" disabled={busy || result.offset + WORK_PAGE_SIZE >= result.taskCount}
                      onPress={() => void changePage(result.offset + WORK_PAGE_SIZE)} />
                    <Text style={styles.copy}>
                      {`${result.offset + 1}–${result.offset + result.tasks.length} of ${result.taskCount}`}
                    </Text>
                  </View>
                ) : null}
              </>
            )}
          </View>
        ) : !searching && !searchError ? <Text style={styles.copy}>Leave the fields empty to browse all work.</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Palette.paper },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 18, borderBottomWidth: 1, borderBottomColor: Palette.line,
  },
  spacer: { width: 42 },
  title: { fontFamily: Fonts.sansBold, color: Palette.ink, fontSize: 19 },
  content: { width: '100%', maxWidth: Layout.content, alignSelf: 'center', padding: 16, paddingBottom: 48, gap: 16 },
  section: { gap: 10 },
  card: { backgroundColor: Palette.surface, borderWidth: 1, borderColor: Palette.line, padding: 14, gap: 8 },
  input: { ...ledgerControls.input, minWidth: 0 },
  label: { fontFamily: Fonts.sansSemiBold, color: Palette.ink, fontSize: 14 },
  copy: { fontFamily: Fonts.sans, color: Palette.steel, fontSize: 14 },
  error: { fontFamily: Fonts.sansSemiBold, color: Palette.alert, fontSize: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  dateField: { flex: 1, minWidth: 135, gap: 5 },
  button: { ...ledgerControls.secondary, alignSelf: 'flex-start', paddingHorizontal: 12 },
  primary: { backgroundColor: Palette.safety },
  dim: { opacity: 0.55 },
  taskHeader: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  taskTitle: { flex: 1, color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 17 },
  notes: { fontFamily: Fonts.sans, color: Palette.ink, fontSize: 14, lineHeight: 20 },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photo: { flexGrow: 1, flexBasis: 125, maxWidth: 260, padding: 6, borderWidth: 1, borderColor: Palette.line },
  thumbnail: { width: '100%', height: 124, backgroundColor: Palette.paper },
});
