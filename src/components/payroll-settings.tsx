import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { DateField, isDateKey } from '@/components/date-field';
import { ledgerControls } from '@/components/site-ledger-ui';
import { Fonts, Palette } from '@/constants/theme';
import { supabase } from '@/lib/supabase';
import {
  formatBusinessDateKey, getDateKeyDayOfWeek, WORK_END_HOUR, WORK_START_HOUR,
} from '@/lib/work-hours';

const BANK_HOLIDAY_REGIONS = [
  { value: 'england-and-wales', label: 'England and Wales' },
  { value: 'scotland', label: 'Scotland' },
  { value: 'northern-ireland', label: 'Northern Ireland' },
] as const;
type BankHolidayRegion = (typeof BANK_HOLIDAY_REGIONS)[number]['value'];
type WorkRule = {
  effective_from: string;
  bank_holiday_region: BankHolidayRegion;
  lunch_start_minute: number | null;
  lunch_minutes: number;
};
type PaidDay = { day: string; region: BankHolidayRegion | 'company' };

const DEFAULT_WORK_RULE: Omit<WorkRule, 'effective_from'> = {
  bank_holiday_region: 'england-and-wales',
  lunch_start_minute: null,
  lunch_minutes: 0,
};
const dateOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' } as const;

function formatTime(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function SettingsButton({ label, onPress, disabled = false }: {
  label: string; onPress: () => void; disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={[styles.button, disabled && styles.disabled]}>
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

function RuleFields({ date, rule, reload }: {
  date: string; rule: Omit<WorkRule, 'effective_from'>; reload: () => Promise<void>;
}) {
  const [region, setRegion] = useState(rule.bank_holiday_region);
  const [hasLunch, setHasLunch] = useState(rule.lunch_minutes > 0);
  const [lunchStart, setLunchStart] = useState(formatTime(rule.lunch_start_minute ?? 12 * 60));
  const [lunchMinutes, setLunchMinutes] = useState(String(rule.lunch_minutes || 30));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function save() {
    if (busy) return;
    const [hour, minute] = lunchStart.split(':').map(Number);
    const start = hour * 60 + minute;
    const length = Number(lunchMinutes);
    if (hasLunch && (
      !/^\d{2}:[0-5]\d$/.test(lunchStart) || !/^\d{1,3}$/.test(lunchMinutes)
      || length < 1 || start < WORK_START_HOUR * 60 || start + length > WORK_END_HOUR * 60
    )) {
      setMessage('Enter a lunch window within 08:00–17:00, with a duration of at least one minute.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const { error } = await supabase.from('payroll_work_rules').upsert({
        effective_from: date,
        bank_holiday_region: region,
        lunch_start_minute: hasLunch ? start : null,
        lunch_minutes: hasLunch ? length : 0,
      });
      if (error) throw error;
      await reload();
      setMessage('Pay rules saved.');
    } catch {
      setMessage('Unable to save pay rules. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Text style={styles.label}>UK bank holiday calendar</Text>
      <View style={styles.row}>
        {BANK_HOLIDAY_REGIONS.map((option) => (
          <Pressable accessibilityRole="radio" accessibilityState={{ checked: region === option.value }}
            disabled={busy} key={option.value} onPress={() => setRegion(option.value)}
            style={[styles.button, region === option.value && styles.selected]}>
            <Text style={styles.label}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.row}>
        <Text style={styles.label}>Deduct unpaid lunch</Text>
        <Switch accessibilityLabel="Deduct unpaid lunch" disabled={busy} onValueChange={setHasLunch}
          value={hasLunch} trackColor={{ true: Palette.safety }} />
      </View>
      {hasLunch ? (
        <>
          <Text style={styles.copy}>Only time worked during this London-time window is deducted from regular hours.</Text>
          <Text style={styles.label}>Lunch start (HH:MM)</Text>
          <TextInput accessibilityLabel="Lunch start (24-hour HH:MM)" editable={!busy}
            value={lunchStart} onChangeText={setLunchStart} maxLength={5} style={styles.input} />
          <Text style={styles.label}>Unpaid minutes</Text>
          <TextInput accessibilityLabel="Unpaid lunch minutes" editable={!busy} inputMode="numeric"
            value={lunchMinutes} onChangeText={setLunchMinutes} maxLength={3} style={styles.input} />
        </>
      ) : null}
      <SettingsButton label={busy ? 'Saving…' : 'Save pay rules'} disabled={busy} onPress={() => void save()} />
      {message ? <Text accessibilityLiveRegion="polite" style={styles.copy}>{message}</Text> : null}
    </>
  );
}

async function fetchBankHolidayDates() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch('https://www.gov.uk/bank-holidays.json', { signal: controller.signal });
    if (!response.ok) throw new Error('Bank holiday feed unavailable.');
    const feed = await response.json() as Record<string, { events?: { date?: string }[] }>;
    return BANK_HOLIDAY_REGIONS.flatMap(({ value }) => {
      const events = feed[value]?.events;
      if (!Array.isArray(events) || events.length === 0) throw new Error('Missing bank holiday region.');
      return events.map((event): PaidDay => {
        if (typeof event?.date !== 'string' || !isDateKey(event.date)) throw new Error('Invalid bank holiday date.');
        return { day: event.date, region: value };
      });
    });
  } finally {
    clearTimeout(timeout);
  }
}

function PaidClosures({ today, days, reload }: { today: string; days: PaidDay[]; reload: () => Promise<void> }) {
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const closures = days.filter((date) => date.region === 'company');
  const dayOfWeek = getDateKeyDayOfWeek(day);

  async function changeCalendar(action: 'add' | 'remove' | 'refresh', date = day) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      if (action === 'remove') {
        const { error } = await supabase.from('payroll_paid_days').delete().eq('day', date).eq('region', 'company');
        if (error) throw error;
      } else {
        const rows = action === 'refresh' ? await fetchBankHolidayDates() : [{ day: date, region: 'company' }];
        const { error } = await supabase.from('payroll_paid_days').upsert(rows, { ignoreDuplicates: true });
        if (error) throw error;
      }
      await reload();
      setMessage({
        add: 'Paid non-working day saved.', remove: 'Company closure removed.', refresh: 'Published UK bank holiday dates imported.',
      }[action]);
    } catch {
      setMessage('Unable to update the calendar. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Paid non-working days</Text>
      <Text style={styles.copy}>Monthly pay credits bank holidays and company closures that fall on weekdays.</Text>
      <DateField label="Company closure date" value={day} onChange={setDay} disabled={busy} />
      <SettingsButton label="Add paid weekday" disabled={busy || dayOfWeek === 0 || dayOfWeek === 6}
        onPress={() => void changeCalendar('add')} />
      {closures.map(({ day: closure }) => (
        <View key={closure} style={styles.row}>
          <Text style={styles.label}>{formatBusinessDateKey(closure, dateOptions)}</Text>
          <SettingsButton label="Remove closure" disabled={busy} onPress={() => void changeCalendar('remove', closure)} />
        </View>
      ))}
      <SettingsButton label={busy ? 'Updating calendar…' : 'Refresh UK bank holidays'} disabled={busy}
        onPress={() => void changeCalendar('refresh')} />
      {message ? <Text accessibilityLiveRegion="polite" style={styles.copy}>{message}</Text> : null}
    </View>
  );
}

export function PayrollSettings({ today }: { today: string }) {
  const [date, setDate] = useState(today);
  const [rules, setRules] = useState<WorkRule[]>();
  const [days, setDays] = useState<PaidDay[]>([]);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    setFailed(false);
    const [rulesResult, daysResult] = await Promise.all([
      supabase.from('payroll_work_rules').select('effective_from, bank_holiday_region, lunch_start_minute, lunch_minutes')
        .order('effective_from', { ascending: false }).returns<WorkRule[]>(),
      supabase.from('payroll_paid_days').select('day, region').eq('region', 'company')
        .order('day', { ascending: false }).returns<PaidDay[]>(),
    ]);
    if (rulesResult.error || daysResult.error) {
      setFailed(true);
      return;
    }
    setRules(rulesResult.data);
    setDays(daysResult.data);
  }, []);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  if (failed) return (
    <View style={styles.card}>
      <Text accessibilityRole="alert" style={styles.copy}>Unable to load pay settings.</Text>
      <SettingsButton label="Try again" onPress={() => void reload()} />
    </View>
  );
  if (!rules) return <ActivityIndicator color={Palette.safety} />;
  const current = rules.find((rule) => rule.effective_from <= today) ?? DEFAULT_WORK_RULE;
  const selected = rules.find((rule) => rule.effective_from <= date) ?? DEFAULT_WORK_RULE;
  const region = BANK_HOLIDAY_REGIONS.find((option) => option.value === current.bank_holiday_region)?.label;

  return (
    <>
      <View style={styles.card}>
        <Text style={styles.heading}>Company pay rules</Text>
        <Text style={styles.copy}>
          {region} · {current.lunch_minutes > 0
            ? `${current.lunch_minutes} unpaid minutes from ${formatTime(current.lunch_start_minute ?? 0)}`
            : 'No unpaid lunch deduction'}
        </Text>
        <DateField label="Effective date" value={date} onChange={setDate} />
        <RuleFields key={date} date={date} rule={selected} reload={reload} />
      </View>
      <PaidClosures today={today} days={days} reload={reload} />
    </>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: Palette.surface, borderColor: Palette.line, borderWidth: 1, padding: 14, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  heading: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 18 },
  label: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 14 },
  copy: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 14 },
  button: { ...ledgerControls.secondary, paddingHorizontal: 10, minHeight: 42 },
  selected: { backgroundColor: Palette.safety },
  disabled: { opacity: 0.5 },
  input: {
    ...ledgerControls.secondary, paddingHorizontal: 12, minHeight: 44,
    color: Palette.ink, fontFamily: Fonts.sans, fontSize: 16,
  },
});
