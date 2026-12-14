import { StyleSheet, Text, View } from 'react-native';

import { LocationLink } from '@/components/location-link';
import { Fonts, Palette } from '@/constants/theme';
import { formatPhotoAddress, formatPhotoCaptureTime, type PhotoAudit } from '@/lib/task-photos';

export function TaskPhotoAudit({ audit }: { audit: PhotoAudit }) {
  return (
    <View style={styles.details}>
      <Text style={styles.text}>{formatPhotoCaptureTime(audit)}</Text>
      <Text style={styles.text}>{formatPhotoAddress(audit)}</Text>
      <LocationLink label="Open in Maps" latitude={audit.latitude} longitude={audit.longitude} />
    </View>
  );
}

const styles = StyleSheet.create({
  details: { gap: 4, marginTop: 4 },
  text: { color: Palette.ink, fontFamily: Fonts.sans, fontSize: 12 },
});
