import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmployeePicker } from '@/components/employee-picker';
import { StatusStamp, ledgerControls } from '@/components/site-ledger-ui';
import { WorkLabelField } from '@/components/work-label-field';
import { Fonts, Layout, Palette } from '@/constants/theme';
import { useOwnerTasks } from '@/hooks/use-tasks';
import { supabase } from '@/lib/supabase';
import { suggestTaskAddresses } from '@/lib/task-geocoding';
import { distanceInKm } from '@/lib/task-location';
import type { AttendanceCoordinates } from '@/types/attendance';
import type { TaskAddressSuggestion } from '@/types/tasks';

function isValidDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const [, yearValue, monthValue, dayValue] = match;
  const year = Number(yearValue);
  const month = Number(monthValue);
  const day = Number(dayValue);
  const date = new Date(year, month - 1, day);

  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function OwnerAssignTaskScreen() {
  const {
    employees,
    tasks,
    clockedInLocations,
    isLoading,
    errorMessage: loadError,
    reload,
  } = useOwnerTasks();
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [siteAddress, setSiteAddress] = useState('');
  const [area, setArea] = useState('');
  const [projectName, setProjectName] = useState('');
  const [notes, setNotes] = useState('');
  const [taskLocation, setTaskLocation] = useState<AttendanceCoordinates | null>(null);
  const [addressSuggestions, setAddressSuggestions] = useState<TaskAddressSuggestion[]>([]);
  const [isSuggestingAddress, setIsSuggestingAddress] = useState(false);
  const [dueDate, setDueDate] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const suggestionRequestId = useRef(0);
  const employeeNames = useMemo(
    () => new Map(employees.map((employee) => [employee.id, employee.full_name])),
    [employees],
  );
  const assignableEmployees = useMemo(
    () => employees.filter((employee) => employee.role === 'employee'),
    [employees],
  );
  const clockedInEmployeeCoordinates = useMemo(() => {
    const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
    return clockedInLocations.flatMap((location) => {
      const employee = employeeById.get(location.employee_id);
      if (!employee) return [];
      return [
        {
          id: employee.id,
          name: employee.full_name,
          coordinate: {
            latitude: location.clock_in_lat,
            longitude: location.clock_in_lng,
          },
        },
      ];
    });
  }, [clockedInLocations, employees]);
  const distancesByEmployeeId = useMemo(() => {
    const distances = new Map<string, number>();
    if (!taskLocation) return distances;

    for (const employee of clockedInEmployeeCoordinates) {
      distances.set(employee.id, distanceInKm(taskLocation, employee.coordinate));
    }
    return distances;
  }, [clockedInEmployeeCoordinates, taskLocation]);
  const sortedEmployees = useMemo(
    () =>
      [...employees].sort((first, second) => {
        const firstDistance = distancesByEmployeeId.get(first.id);
        const secondDistance = distancesByEmployeeId.get(second.id);
        if (firstDistance != null && secondDistance != null) return firstDistance - secondDistance;
        if (firstDistance != null) return -1;
        if (secondDistance != null) return 1;
        return first.full_name.localeCompare(second.full_name);
      }),
    [distancesByEmployeeId, employees],
  );

  useEffect(() => {
    const query = siteAddress.trim();
    if (query.length < 3 || taskLocation) return;

    const requestId = ++suggestionRequestId.current;
    const timeoutId = setTimeout(() => {
      setIsSuggestingAddress(true);
      void suggestTaskAddresses(query)
        .then((suggestions) => {
          if (requestId === suggestionRequestId.current) setAddressSuggestions(suggestions);
        })
        .catch(() => {
          if (requestId === suggestionRequestId.current) setAddressSuggestions([]);
        })
        .finally(() => {
          if (requestId === suggestionRequestId.current) setIsSuggestingAddress(false);
        });
    }, 700);

    return () => {
      clearTimeout(timeoutId);
      if (requestId === suggestionRequestId.current) suggestionRequestId.current += 1;
    };
  }, [siteAddress, taskLocation]);

  function changeSiteAddress(value: string) {
    setSiteAddress(value);
    setTaskLocation(null);
    setAddressSuggestions([]);
    setIsSuggestingAddress(value.trim().length >= 3);
    setSuccessMessage(null);
  }

  function selectAddressSuggestion(suggestion: TaskAddressSuggestion) {
    setSiteAddress(suggestion.label);
    setTaskLocation({ latitude: suggestion.latitude, longitude: suggestion.longitude });
    setAddressSuggestions([]);
    setIsSuggestingAddress(false);
    setFormError(null);
    setSuccessMessage(null);
  }

  async function submitTask() {
    if (selectedEmployeeIds.length === 0 || !title.trim() || !siteAddress.trim() || !taskLocation) {
      setFormError('Select at least one employee, enter a title, and set the task location.');
      return;
    }

    const normalizedDueDate = dueDate.trim();
    if (normalizedDueDate && !isValidDate(normalizedDueDate)) {
      setFormError('Enter the due date as YYYY-MM-DD.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    setSuccessMessage(null);

    const { error } = await supabase.rpc('assign_work_tasks', {
      p_employee_ids: selectedEmployeeIds,
      p_title: title.trim(),
      p_address: siteAddress.trim(),
      p_lat: taskLocation.latitude,
      p_lng: taskLocation.longitude,
      p_due: normalizedDueDate || null,
      p_area: area,
      p_project: projectName,
      p_notes: notes,
    });

    if (error) {
      setFormError(error.message);
      setIsSubmitting(false);
      return;
    }

    setTitle('');
    setSiteAddress('');
    setArea('');
    setProjectName('');
    setNotes('');
    setTaskLocation(null);
    setDueDate('');
    setSuccessMessage(
      `Task assigned to ${selectedEmployeeIds.length} ${selectedEmployeeIds.length === 1 ? 'employee' : 'employees'}.`,
    );
    setIsSubmitting(false);
    await reload();
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={({ pressed }) => pressed && styles.pressed}>
          <Text style={styles.back}>‹ Back</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Assign task</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.formCard}>
          <Text style={styles.sectionTitle}>New task</Text>

          <Text style={styles.label}>Task title</Text>
          <TextInput
            editable={!isSubmitting}
            onChangeText={setTitle}
            placeholder="Install replacement unit"
            placeholderTextColor={Palette.steel}
            style={styles.input}
            value={title}
          />

          <Text style={styles.label}>Site address</Text>
          <TextInput
            editable={!isSubmitting}
            multiline
            onChangeText={changeSiteAddress}
            placeholder="123 Main Street, city"
            placeholderTextColor={Palette.steel}
            style={[styles.input, styles.multilineInput]}
            value={siteAddress}
          />
          {isSuggestingAddress ? (
            <Text style={styles.suggestionStatus}>Searching addresses…</Text>
          ) : addressSuggestions.length > 0 ? (
            <View style={styles.suggestionList}>
              {addressSuggestions.map((suggestion) => (
                <Pressable
                  accessibilityRole="button"
                  key={`${suggestion.latitude},${suggestion.longitude}`}
                  onPress={() => selectAddressSuggestion(suggestion)}
                  style={({ pressed }) => [styles.suggestionOption, pressed && styles.pressed]}>
                  <Text style={styles.suggestionText}>{suggestion.label}</Text>
                </Pressable>
              ))}
              <Pressable
                accessibilityRole="link"
                onPress={() => {
                  void Linking.openURL('https://www.openstreetmap.org/copyright').catch(() => {});
                }}
                style={styles.suggestionAttributionButton}>
                <Text style={styles.suggestionAttribution}>Address data © OpenStreetMap contributors</Text>
              </Pressable>
            </View>
          ) : siteAddress.trim().length >= 3 && !taskLocation ? (
            <Text style={styles.suggestionStatus}>No matches yet. Add the town or postcode.</Text>
          ) : null}

          <View style={styles.workFields}>
            <WorkLabelField label="Area / Site (optional)" field="area" value={area}
              onChange={setArea} disabled={isSubmitting} />
            <WorkLabelField label="Project name (optional)" field="project" value={projectName}
              onChange={setProjectName} disabled={isSubmitting} />
          </View>
          <Text style={styles.label}>Owner notes (optional)</Text>
          <TextInput accessibilityLabel="Owner notes" editable={!isSubmitting} multiline maxLength={2000}
            value={notes} onChangeText={setNotes} style={[styles.input, styles.multilineInput]} />

          <Text style={styles.label}>Employees</Text>
          <EmployeePicker
            distancesByEmployeeId={distancesByEmployeeId}
            employees={sortedEmployees.filter((employee) => employee.role === 'employee')}
            onChange={setSelectedEmployeeIds}
            value={selectedEmployeeIds}
          />
          <Text style={styles.pickerHint}>
            {taskLocation
              ? 'Tap each name to select several employees; selections stay checked until you tap Done. Use Select all to choose everyone. Each gets an individual copy with separate completion tracking. Clocked-in employees are sorted nearest first.'
              : 'Tap each name to select several employees; selections stay checked until you tap Done. Use Select all to choose everyone. Each gets an individual copy with separate completion tracking. Set the task location to compare distances.'}
          </Text>

          <Text style={styles.label}>Due date (optional)</Text>
          <TextInput
            autoCapitalize="none"
            editable={!isSubmitting}
            maxLength={10}
            onChangeText={setDueDate}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={Palette.steel}
            style={[styles.input, styles.dateInput]}
            value={dueDate}
          />

          {formError ? <Text style={styles.error}>{formError}</Text> : null}
          {successMessage ? <Text style={styles.success}>{successMessage}</Text> : null}

          <Pressable
            disabled={isSubmitting || assignableEmployees.length === 0}
            onPress={() => void submitTask()}
            style={[styles.submitButton, (isSubmitting || assignableEmployees.length === 0) && styles.disabled]}>
            {isSubmitting ? (
              <ActivityIndicator color={Palette.ink} />
            ) : (
              <Text style={styles.submitButtonText}>
                {selectedEmployeeIds.length > 1
                  ? `Assign task to ${selectedEmployeeIds.length} employees`
                  : 'Assign task'}
              </Text>
            )}
          </Pressable>
        </View>

        <View style={styles.tasksSection}>
          <View style={styles.tasksHeader}>
            <Text style={styles.sectionTitle}>All tasks</Text>
            <Text style={styles.taskCount}>{tasks.length}</Text>
          </View>

          {isLoading ? (
            <ActivityIndicator color={Palette.safety} style={styles.listLoader} />
          ) : loadError ? (
            <View style={styles.loadError}>
              <Text style={styles.error}>{loadError}</Text>
              <Pressable onPress={() => void reload()}>
                <Text style={styles.retry}>Try again</Text>
              </Pressable>
            </View>
          ) : tasks.length === 0 ? (
            <Text style={styles.empty}>No tasks have been assigned yet.</Text>
          ) : (
            tasks.map((task) => (
              <Pressable
                accessibilityRole="button"
                key={task.id}
                onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: task.id } })}
                style={styles.taskCard}>
                <View style={styles.taskCardHeader}>
                  <Text style={styles.taskTitle}>{task.title}</Text>
                  <StatusStamp tone={task.status === 'completed' ? 'positive' : 'warning'}>
                    {task.status}
                  </StatusStamp>
                </View>
                <Text style={styles.taskMeta}>
                  {employeeNames.get(task.assigned_to) ?? 'Unknown employee'}
                </Text>
                <Text style={styles.taskAddress}>{task.site_address}</Text>
              </Pressable>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Palette.paper },
  header: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    borderBottomWidth: 1,
    borderBottomColor: Palette.line,
    backgroundColor: Palette.paper,
  },
  back: { width: 72, color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 15 },
  headerTitle: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 18 },
  headerSpacer: { width: 72 },
  content: { width: '100%', maxWidth: Layout.content, alignSelf: 'center', padding: 24, paddingBottom: 52 },
  formCard: { width: '100%', maxWidth: 680, alignSelf: 'center', backgroundColor: Palette.surface, borderTopColor: Palette.ink, borderTopWidth: 2, borderBottomColor: Palette.line, borderBottomWidth: 1, padding: 22 },
  sectionTitle: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 22 },
  label: { color: Palette.ink, fontFamily: Fonts.sansMedium, fontSize: 14, marginTop: 18, marginBottom: 8 },
  input: { ...ledgerControls.input },
  dateInput: { fontFamily: Fonts.mono },
  multilineInput: { minHeight: 88, paddingTop: 13, textAlignVertical: 'top' },
  workFields: { gap: 14, marginTop: 18 },
  suggestionStatus: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 12, marginTop: 8 },
  suggestionList: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: Palette.line,
    backgroundColor: Palette.surface,
  },
  suggestionOption: { borderBottomWidth: 1, borderBottomColor: Palette.line, padding: 12 },
  suggestionText: { color: Palette.ink, fontFamily: Fonts.sans, fontSize: 14, lineHeight: 20 },
  suggestionAttributionButton: { alignSelf: 'flex-start' },
  suggestionAttribution: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 10, padding: 8, textDecorationLine: 'underline' },
  pickerHint: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 12, lineHeight: 18, marginTop: 7 },
  error: { color: Palette.alert, fontFamily: Fonts.sans, fontSize: 14, lineHeight: 20, marginTop: 14 },
  success: { color: Palette.onSite, fontFamily: Fonts.sansMedium, fontSize: 14, lineHeight: 20, marginTop: 14 },
  submitButton: { ...ledgerControls.primary, marginTop: 22 },
  submitButtonText: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 16 },
  disabled: { opacity: 0.6 },
  tasksSection: { marginTop: 28 },
  tasksHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomColor: Palette.ink, borderBottomWidth: 2, paddingBottom: 10 },
  taskCount: { color: Palette.steel, fontFamily: Fonts.sansSemiBold, fontSize: 13 },
  taskCard: { backgroundColor: Palette.surface, borderBottomWidth: 1, borderBottomColor: Palette.line, padding: 16 },
  taskCardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  taskTitle: { flex: 1, color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 16 },
  taskMeta: { color: Palette.ink, fontFamily: Fonts.sansMedium, fontSize: 13, marginTop: 8 },
  taskAddress: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 14, lineHeight: 20, marginTop: 4 },
  listLoader: { marginTop: 28 },
  loadError: { alignItems: 'center', padding: 20 },
  retry: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 14, marginTop: 8 },
  empty: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 15, textAlign: 'center', padding: 24 },
  pressed: { opacity: 0.65 },
});
