import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Fonts, Palette, Radius } from '@/constants/theme';

function VideoPlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  const { status } = useEvent(player, 'statusChange', { status: player.status });

  return (
    <View style={styles.frame}>
      <VideoView player={player} nativeControls contentFit="contain" style={StyleSheet.absoluteFill} />
      {status === 'error' ? <Text style={styles.error}>Unable to play this video.</Text> : null}
    </View>
  );
}

export function TaskVideoPreview({ uri, label = 'Play video' }: { uri: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.preview}>
        <Text style={styles.buttonText}>{label}</Text>
      </Pressable>
      {open ? (
        <Modal animationType="fade" onRequestClose={close}>
          <SafeAreaView style={styles.modal}>
            <Pressable accessibilityRole="button" onPress={close} style={styles.close}>
              <Text style={styles.buttonText}>Close video</Text>
            </Pressable>
            <VideoPlayer uri={uri} />
          </SafeAreaView>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  preview: {
    flex: 1, minHeight: 72, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 8, paddingVertical: 16, borderRadius: Radius.control, backgroundColor: Palette.ink,
  },
  buttonText: { color: Palette.surface, fontFamily: Fonts.sansBold, textAlign: 'center', fontSize: 14 },
  modal: { flex: 1, backgroundColor: Palette.ink },
  close: { alignSelf: 'flex-end', minHeight: 48, justifyContent: 'center', paddingHorizontal: 20 },
  frame: { flex: 1, backgroundColor: '#000' },
  error: { color: Palette.surface, fontFamily: Fonts.sans, padding: 16, textAlign: 'center' },
});
