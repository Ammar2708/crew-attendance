import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { ledgerControls } from '@/components/site-ledger-ui';
import { Fonts, Palette } from '@/constants/theme';
import { getWorkValues, type WorkField } from '@/lib/work-search';

export function WorkLabelField({ label, field, value, onChange, disabled }: {
  label: string;
  field: WorkField;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (!open || disabled) return;
    let current = true;
    const timer = setTimeout(() => {
      void getWorkValues(field, value).then((options) => {
        if (!current) return;
        setSuggestions(options);
        setStatus(options.length ? '' : 'No previously used values match.');
      }).catch(() => {
        if (current) setStatus('Unable to load previous values.');
      });
    }, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [disabled, field, open, value]);

  function showSuggestions() {
    if (open) return;
    setSuggestions([]);
    setStatus('Loading previous values…');
    setOpen(true);
  }

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <TextInput accessibilityLabel={label} editable={!disabled} maxLength={120} value={value}
          onChangeText={(text) => {
            onChange(text);
            setSuggestions([]);
            setStatus('Loading previous values…');
            setOpen(true);
          }}
          onSubmitEditing={() => setOpen(false)}
          style={styles.input} />
        <Pressable accessibilityRole="button" accessibilityLabel={`Previous values for ${label}`}
          accessibilityState={{ expanded: open }} disabled={disabled}
          onPress={() => { if (open) setOpen(false); else showSuggestions(); }}
          style={styles.toggle}>
          <Text style={styles.label}>{open ? 'Hide' : 'Choose'}</Text>
        </Pressable>
      </View>
      {open && !disabled ? (
        <ScrollView style={styles.options} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {status ? <Text accessibilityLiveRegion="polite" style={styles.status}>{status}</Text> : null}
          {suggestions.map((option) => (
            <Pressable accessibilityRole="button" key={option} style={styles.option}
              onPress={() => { onChange(option); setOpen(false); }}>
              <Text style={styles.label}>{option}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  row: { flexDirection: 'row', gap: 6, alignItems: 'stretch' },
  label: { color: Palette.ink, fontFamily: Fonts.sansMedium, fontSize: 14 },
  input: { ...ledgerControls.input, flex: 1, minWidth: 0 },
  toggle: { ...ledgerControls.secondary, paddingHorizontal: 10 },
  options: { borderWidth: 1, borderColor: Palette.line, maxHeight: 220 },
  option: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderBottomWidth: 1, borderColor: Palette.line },
  status: { color: Palette.steel, fontFamily: Fonts.sans, padding: 10 },
});
