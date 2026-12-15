import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { DateField } from '@/components/date-field';
import { ledgerControls } from '@/components/site-ledger-ui';
import { Fonts, Palette } from '@/constants/theme';
import { supabase } from '@/lib/supabase';
import { WORK_END_HOUR, WORK_START_HOUR } from '@/lib/work-hours';

type WorkRule = {
  effective_from: string;
  lunch_start_minute: number | null;
  lunch_minutes: number;
};

const DEFAULT_WORK_RULE: Omit<WorkRule, 'effective_from'> = {
  lunch_start_minute: null,
  lunch_minutes: 0,
};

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

export function PayrollSettings({ today }: { today: string }) {
  const [date, setDate] = useState(today);
  const [rules, setRules] = useState<WorkRule[]>();
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    setFailed(false);
    const { data, error } = await supabase.from('payroll_work_rules')
      .select('effective_from, lunch_start_minute, lunch_minutes')
      .order('effective_from', { ascending: false }).returns<WorkRule[]>();
    if (error) {
      setFailed(true);
      return;
    }
    setRules(data);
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

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Lunch settings</Text>
      <Text style={styles.copy}>
        {current.lunch_minutes > 0
          ? `${current.lunch_minutes} unpaid minutes from ${formatTime(current.lunch_start_minute ?? 0)}`
          : 'No unpaid lunch deduction'}
      </Text>
      <DateField label="Effective date" value={date} onChange={setDate} />
      <RuleFields key={date} date={date} rule={selected} reload={reload} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: Palette.surface, borderColor: Palette.line, borderWidth: 1, padding: 14, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  heading: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 18 },
  label: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 14 },
  copy: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 14 },
  button: { ...ledgerControls.secondary, paddingHorizontal: 10, minHeight: 42 },
  disabled: { opacity: 0.5 },
  input: {
    ...ledgerControls.secondary, paddingHorizontal: 12, minHeight: 44,
    color: Palette.ink, fontFamily: Fonts.sans, fontSize: 16,
  },
});
