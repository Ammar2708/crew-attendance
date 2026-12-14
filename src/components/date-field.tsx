import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ledgerControls } from '@/components/site-ledger-ui';
import { Fonts, Palette } from '@/constants/theme';
import { addDaysToDateKey, formatBusinessDateKey, getDateKeyDayOfWeek } from '@/lib/work-hours';

export function isDateKey(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const displayOptions = { day: 'numeric', month: 'short', year: 'numeric' } as const;

export function DateField({
  label, value, onChange, disabled,
}: {
  label: string;
  value: string;
  onChange: (date: string) => void;
  disabled?: boolean;
}) {
  const [month, setMonth] = useState<string | null>(null);
  const [typedDate, setTypedDate] = useState('');
  const weekOffset = month ? (getDateKeyDayOfWeek(month) + 6) % 7 : 0;

  function select(date: string) {
    onChange(date);
    setMonth(null);
  }

  function moveMonth(direction: number) {
    if (!month) return;
    const [year, monthNumber] = month.split('-').map(Number);
    const nextMonth = new Date(Date.UTC(year, monthNumber - 1 + direction, 1, 12)).toISOString().slice(0, 10);
    if (isDateKey(nextMonth)) setMonth(nextMonth);
  }

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable accessibilityLabel={`${label}, ${formatBusinessDateKey(value, displayOptions)}`}
        accessibilityRole="button" disabled={disabled}
        onPress={() => { setMonth(`${value.slice(0, 7)}-01`); setTypedDate(value); }}
        style={styles.control}>
        <Text style={styles.label}>{formatBusinessDateKey(value, displayOptions)}</Text>
      </Pressable>
      <Modal transparent animationType="fade" visible={month !== null} onRequestClose={() => setMonth(null)}>
        {month ? (
          <View style={styles.backdrop}>
            <View accessibilityViewIsModal style={styles.calendar}>
              <View style={styles.calendarHeader}>
                <Pressable accessibilityLabel="Previous month" accessibilityRole="button"
                  onPress={() => moveMonth(-1)} style={styles.arrow}><Text style={styles.label}>‹</Text></Pressable>
                <Text style={styles.label}>{formatBusinessDateKey(month, { month: 'long', year: 'numeric' })}</Text>
                <Pressable accessibilityLabel="Next month" accessibilityRole="button"
                  onPress={() => moveMonth(1)} style={styles.arrow}><Text style={styles.label}>›</Text></Pressable>
              </View>
              <View style={styles.grid}>
                {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((day) => (
                  <View key={day} style={styles.cell}><Text style={styles.label}>{day}</Text></View>
                ))}
                {Array.from({ length: 42 }, (_, index) => {
                  const date = addDaysToDateKey(month, index - weekOffset);
                  const inMonth = date.slice(0, 7) === month.slice(0, 7);
                  return inMonth ? (
                    <Pressable accessibilityLabel={formatBusinessDateKey(date, displayOptions)}
                      accessibilityRole="button" accessibilityState={{ selected: date === value }}
                      key={index} onPress={() => select(date)}
                      style={[styles.cell, date === value && styles.selected]}>
                      <Text style={styles.label}>{Number(date.slice(-2))}</Text>
                    </Pressable>
                  ) : <View key={index} style={styles.cell} />;
                })}
              </View>
              <TextInput accessibilityLabel="Date in YYYY-MM-DD format" value={typedDate}
                onChangeText={setTypedDate} maxLength={10} placeholder="YYYY-MM-DD"
                style={styles.control} onSubmitEditing={() => {
                  if (isDateKey(typedDate)) select(typedDate);
                }} />
              <View style={styles.calendarHeader}>
                <Pressable accessibilityRole="button" onPress={() => setMonth(null)} style={styles.control}>
                  <Text style={styles.label}>Cancel</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={!isDateKey(typedDate)}
                  onPress={() => select(typedDate)}
                  style={[styles.control, !isDateKey(typedDate) && styles.disabled]}>
                  <Text style={styles.label}>Use date</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { flexGrow: 1, gap: 5 },
  label: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 14 },
  control: {
    ...ledgerControls.secondary, paddingHorizontal: 12, minHeight: 44,
    color: Palette.ink, fontFamily: Fonts.sans, fontSize: 16,
  },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(26,32,41,0.65)', padding: 12 },
  calendar: { backgroundColor: Palette.surface, padding: 12, gap: 8, width: '100%', maxWidth: 340 },
  calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { ...ledgerControls.secondary, width: 44, minHeight: 44 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '14.28%', minHeight: 34, alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: Palette.safety },
  disabled: { opacity: 0.45 },
});
