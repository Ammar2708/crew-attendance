import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { DateField } from '@/components/date-field';
import { EmployeePicker } from '@/components/employee-picker';
import { PayrollSettings } from '@/components/payroll-settings';
import { FolderToggle, ledgerControls } from '@/components/site-ledger-ui';
import { Fonts, Layout, Palette } from '@/constants/theme';
import { supabase } from '@/lib/supabase';
import {
  formatMoney, formatWageDays, formatWageHours, formatWageLinePeriod, formatWageRate, getSalarySummary, WAGE_CURRENCY,
  type EmployeeSalary, type PayType, type SalarySummary, type WageRate,
} from '@/lib/wages';
import {
  addDaysToDateKey, formatBusinessDateKey, getBusinessDateKey, getDateKeyDayOfWeek,
} from '@/lib/work-hours';
import type { EmployeeProfile } from '@/types/tasks';

const PAY_TYPES = [
  { value: 'daily', label: 'Daily' }, { value: 'hourly', label: 'Hourly' },
  { value: 'monthly', label: 'Monthly' },
] as const;
const PERIODS = [
  { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' }, { value: 'custom', label: 'Custom' },
] as const;
const dateOptions = { day: 'numeric', month: 'short', year: 'numeric' } as const;

function Action({ label, onPress, disabled = false }: {
  label: string; onPress: () => void; disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={[styles.action, disabled && styles.disabled]}>
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

function loadRates(employeeId: string) {
  return supabase.from('employee_wages')
    .select('id, pay_type, rate, overtime_rate, effective_from, employees!inner(id)')
    .eq('employee_id', employeeId).eq('employees.role', 'employee').eq('employees.is_active', true)
    .order('effective_from', { ascending: false }).returns<WageRate[]>();
}

function RateEditor({ employeeId, today }: { employeeId: string; today: string }) {
  const [history, setHistory] = useState<WageRate[]>();
  const [payType, setPayType] = useState<PayType>('daily');
  const [rate, setRate] = useState('');
  const [overtimeRate, setOvertimeRate] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState('');
  const currentRate = history?.find((entry) => entry.effective_from <= today);

  const reload = useCallback(async () => {
    setLoadFailed(false);
    const { data, error } = await loadRates(employeeId);
    setLoadFailed(Boolean(error));
    setHistory(data ?? undefined);
  }, [employeeId]);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  async function save() {
    if (saving) return;
    const base = rate.trim().replace(',', '.');
    const overtime = payType === 'hourly' ? overtimeRate.trim().replace(',', '.') : '';
    const amountPattern = /^\d{1,12}(?:\.\d{1,2})?$/;
    if (!amountPattern.test(base) || (overtime !== '' && !amountPattern.test(overtime))) {
      setMessage('Enter valid non-negative amounts with up to two decimal places.');
      return;
    }
    setSaving(true);
    setMessage('');
    try {
      const { error } = await supabase.from('employee_wages').insert({
        employee_id: employeeId, pay_type: payType, rate: Number(base),
        overtime_rate: overtime === '' ? null : Number(overtime), effective_from: effectiveDate,
      });
      if (error?.code === '23505') {
        setMessage('A rate already starts on that date. Choose a different effective date.');
        return;
      }
      if (error) throw error;
      setRate('');
      setOvertimeRate('');
      setMessage('Wage rate saved.');
      await reload();
    } catch {
      setMessage('Unable to save the wage rate. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  if (loadFailed) return (
    <View style={styles.card}>
      <Text accessibilityRole="alert" style={styles.copy}>Unable to load wage history.</Text>
      <Action label="Try again" onPress={() => void reload()} />
    </View>
  );
  if (!history) return <ActivityIndicator color={Palette.safety} />;

  return (
    <>
      <View style={styles.card}>
        <Text style={styles.heading}>Current rate</Text>
        <Text style={styles.copy}>{currentRate ? formatWageRate(currentRate) : 'Wage not set'}</Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.heading}>Add a wage rate</Text>
        <FolderToggle value={payType} options={PAY_TYPES} onChange={setPayType} />
        <Text style={styles.label}>{`Rate (${WAGE_CURRENCY})`}</Text>
        <TextInput accessibilityLabel={`Rate in ${WAGE_CURRENCY}`} editable={!saving}
          inputMode="decimal" onChangeText={setRate} style={styles.input} value={rate} />
        {payType === 'hourly' ? (
          <>
            <Text style={styles.label}>{`Overtime rate (${WAGE_CURRENCY}, optional)`}</Text>
            <TextInput accessibilityLabel={`Overtime rate in ${WAGE_CURRENCY}, optional`}
              placeholder="Uses hourly rate if empty" placeholderTextColor={Palette.steel}
              editable={!saving} inputMode="decimal" onChangeText={setOvertimeRate}
              style={styles.input} value={overtimeRate} />
          </>
        ) : null}
        <DateField label="Effective date" value={effectiveDate} onChange={setEffectiveDate} disabled={saving} />
        <Action label={saving ? 'Saving…' : 'Save wage rate'} disabled={saving} onPress={() => void save()} />
        {message ? <Text accessibilityLiveRegion="polite" style={styles.copy}>{message}</Text> : null}
      </View>
      <View style={styles.card}>
        <Text style={styles.heading}>Rate history</Text>
        {history.length === 0 ? <Text style={styles.copy}>No wage rates recorded.</Text> : history.map((entry) => (
          <View key={entry.id} style={styles.rateLine}>
            <Text style={styles.label}>{formatBusinessDateKey(entry.effective_from, dateOptions)}</Text>
            <Text style={styles.copy}>{formatWageRate(entry)}</Text>
          </View>
        ))}
      </View>
    </>
  );
}

function WageSetup({ today }: { today: string }) {
  const [employees, setEmployees] = useState<EmployeeProfile[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const selectedEmployee = employees?.find(({ id }) => id === selected[0]);
  const reload = useCallback(async () => {
    setLoadFailed(false);
    const { data, error } = await supabase.from('employees').select('id, full_name, role, is_active')
      .eq('role', 'employee').eq('is_active', true)
      .order('full_name').returns<EmployeeProfile[]>();
    setLoadFailed(Boolean(error));
    setEmployees(data ?? undefined);
  }, []);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  if (loadFailed) return (
    <View style={styles.card}>
      <Text accessibilityRole="alert" style={styles.copy}>Unable to load employees.</Text>
      <Action label="Try again" onPress={() => void reload()} />
    </View>
  );
  if (!employees) return <ActivityIndicator color={Palette.safety} />;
  if (employees.length === 0) return <Text style={styles.copy}>No active employees.</Text>;

  return (
    <>
      <EmployeePicker employees={employees} value={selected} onChange={setSelected} singleSelect />
      {selectedEmployee ? <RateEditor key={selectedEmployee.id} employeeId={selectedEmployee.id} today={today} /> : null}
    </>
  );
}

function EmployeeBreakdown({ employee }: { employee: EmployeeSalary }) {
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Text style={styles.heading}>{employee.full_name}</Text>
        <Text style={styles.heading}>{employee.has_wage ? formatMoney(employee.total) : 'Wage not set'}</Text>
      </View>
      <Text style={styles.copy}>{employee.days_present} days present</Text>
      <Text style={styles.copy}>{formatWageHours(employee.regular_hours, employee.overtime_hours)}</Text>
      {employee.unrated_days > 0 || employee.unrated_hours > 0 ? (
        <Text style={styles.copy}>
          No rate on file for {employee.unrated_days} days present and {employee.unrated_hours.toFixed(2)} hours.
        </Text>
      ) : null}
      {employee.has_wage && employee.lines.length === 0 ? <Text style={styles.copy}>No payable work recorded.</Text> : null}
      {employee.lines.map((line) => (
        <View key={`${line.effective_from}:${line.month ?? ''}`} style={styles.rateLine}>
          <Text style={styles.label}>{formatWageLinePeriod(line)}</Text>
          <Text style={styles.copy}>{formatWageRate(line)}</Text>
          <Text style={styles.copy}>{formatWageDays(line)}</Text>
          <Text style={styles.copy}>{formatWageHours(line.regular_hours, line.overtime_hours)}</Text>
          <Text style={styles.label}>{formatMoney(line.total)}</Text>
        </View>
      ))}
    </View>
  );
}

function SalaryResults({ start, end }: { start: string; end: string }) {
  const [summary, setSummary] = useState<SalarySummary>();
  const [failed, setFailed] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const reload = useCallback(async () => {
    setFailed(false);
    try {
      setSummary(await getSalarySummary(start, end));
    } catch {
      setFailed(true);
    }
  }, [start, end]);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  async function exportSummary() {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const { downloadPayrollSummary } = await import('@/lib/report-export');
      const latestSummary = await getSalarySummary(start, end);
      await downloadPayrollSummary(latestSummary, start, end);
    } catch (error) {
      Alert.alert('Download failed', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setIsExporting(false);
    }
  }

  if (failed) return (
    <View style={styles.card}>
      <Text accessibilityRole="alert" style={styles.copy}>Unable to load the salary summary.</Text>
      <Action label="Try again" onPress={() => void reload()} />
    </View>
  );
  if (!summary) return <ActivityIndicator color={Palette.safety} />;
  return (
    <>
      <View style={[styles.card, styles.row]}>
        <Text style={styles.heading}>Grand total</Text>
        <Text style={styles.heading}>{formatMoney(summary.grand_total)}</Text>
      </View>
      <Action label={isExporting ? 'Preparing PDF…' : 'Download all-employee PDF'}
        onPress={() => void exportSummary()} disabled={isExporting} />
      {summary.employees.length === 0 ? <Text style={styles.copy}>No active employees.</Text> : null}
      {summary.employees.map((employee) => <EmployeeBreakdown key={employee.employee_id} employee={employee} />)}
    </>
  );
}

function SalaryPeriods({ today }: { today: string }) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]['value']>('week');
  const monthStart = `${today.slice(0, 7)}-01`;
  const [customStart, setCustomStart] = useState(monthStart);
  const [customEnd, setCustomEnd] = useState(today);
  const start = {
    week: addDaysToDateKey(today, -((getDateKeyDayOfWeek(today) + 6) % 7)),
    month: monthStart, year: `${today.slice(0, 4)}-01-01`, custom: customStart,
  }[period];
  const end = period === 'custom' ? customEnd : today;

  return (
    <>
      <FolderToggle value={period} onChange={setPeriod} options={PERIODS} />
      {period === 'custom' ? (
        <View style={styles.row}>
          <DateField label="From" value={customStart} onChange={setCustomStart} />
          <DateField label="To" value={customEnd} onChange={setCustomEnd} />
        </View>
      ) : null}
      {start > end ? <Text accessibilityRole="alert" style={styles.copy}>The end date must be on or after the start date.</Text> : (
        <>
          <Text style={styles.copy}>{formatBusinessDateKey(start, dateOptions)} – {formatBusinessDateKey(end, dateOptions)}</Text>
          <SalaryResults key={`${start}:${end}`} start={start} end={end} />
        </>
      )}
    </>
  );
}

export function OwnerWagesScreen() {
  const [view, setView] = useState<'summary' | 'setup' | 'settings'>('summary');
  const today = getBusinessDateKey(new Date());

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" onPress={() => router.canGoBack() ? router.back() : router.replace('/')}>
          <Text style={styles.label}>‹ Back</Text>
        </Pressable>
        <Text style={styles.heading}>Wages</Text>
        <View style={styles.spacer} />
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <FolderToggle value={view} onChange={setView} options={[
          { value: 'summary', label: 'Salary summary' }, { value: 'setup', label: 'Wage setup' },
          { value: 'settings', label: 'Pay settings' },
        ]} />
        {view === 'summary' ? <SalaryPeriods today={today} /> : null}
        {view === 'setup' ? <WageSetup today={today} /> : null}
        {view === 'settings' ? <PayrollSettings today={today} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Palette.paper },
  header: {
    minHeight: 62, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: Palette.line,
  },
  spacer: { width: 42 },
  content: { width: '100%', alignSelf: 'center', maxWidth: Layout.narrow, padding: 20, gap: 16 },
  card: { backgroundColor: Palette.surface, borderColor: Palette.line, borderWidth: 1, padding: 14, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  heading: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 18 },
  label: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 14 },
  copy: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 14 },
  rateLine: { borderTopWidth: 1, borderTopColor: Palette.line, paddingTop: 8, gap: 4 },
  action: { ...ledgerControls.primary, minHeight: 44, marginTop: 4 },
  disabled: { opacity: 0.5 },
  input: {
    ...ledgerControls.secondary, paddingHorizontal: 12, minHeight: 44,
    color: Palette.ink, fontFamily: Fonts.sans, fontSize: 16,
  },
});
