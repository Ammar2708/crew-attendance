import { CameraView, useMicrophonePermissions } from 'expo-camera';
import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, View, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TaskWebCamera, type TaskWebCameraHandle } from '@/components/task-web-camera';
import { Fonts, Palette, Radius } from '@/constants/theme';
import { supabase } from '@/lib/supabase';
import {
  MAX_TASK_VIDEO_BYTES, MAX_TASK_VIDEO_SECONDS, TASK_VIDEO_BITRATE, releaseTaskCapture,
  taskVideoContentType, type CapturedTaskMedia, type TaskMediaKind,
} from '@/lib/task-media';
import { capturePhotoLocation } from '@/lib/task-photo-location';

type CaptureStatus = 'idle' | 'requesting' | 'recording' | 'finishing';

const ZOOM_STEPS = 10;

type Props = {
  taskId: string;
  onCapture: (capture: CapturedTaskMedia) => void;
  onClose: () => void;
};

async function recordCaptureTime(taskId: string, id: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const { error } = await supabase.rpc('begin_task_photo_capture', {
      p_task_id: taskId, p_photo_id: id,
    }).abortSignal(controller.signal);
    return !error;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export function TaskCamera({ taskId, onCapture, onClose }: Props) {
  const cameraRef = useRef<CameraView>(null);
  const browserCameraRef = useRef<TaskWebCameraHandle>(null);
  const mounted = useRef(false);
  const statusRef = useRef<CaptureStatus>('idle');
  const [micPermission, requestMicPermission] = useMicrophonePermissions({ get: Platform.OS !== 'web' });
  const [selection, setSelection] = useState<{ mode: TaskMediaKind }>({ mode: 'photo' });
  const selectionRef = useRef(selection);
  const { mode } = selection;
  const [ready, setReady] = useState(false);
  const [zoomStep, setZoomStep] = useState(0);
  const [torch, setTorch] = useState(false);
  const [status, setStatus] = useState<CaptureStatus>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [showMicSettings, setShowMicSettings] = useState(false);
  const recording = status === 'recording';
  const busy = status !== 'idle';
  const nativeZoom = zoomStep / ZOOM_STEPS;
  const webPhotoZoom = 1 + nativeZoom;
  const zoomLabel = Platform.OS === 'web' ? `${webPhotoZoom}×` : `Zoom ${Math.round(nativeZoom * 100)}%`;
  const zoomOutDisabled = !ready || busy || zoomStep === 0;
  const zoomInDisabled = !ready || busy || zoomStep === ZOOM_STEPS;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setSeconds(Math.min(MAX_TASK_VIDEO_SECONDS, Math.floor((Date.now() - startedAt) / 1_000)));
    }, 250);
    return () => clearInterval(timer);
  }, [recording]);

  const cameraReady = useCallback(() => {
    if (selectionRef.current === selection) setReady(true);
  }, [selection]);

  const cameraError = useCallback((message: string) => {
    if (selectionRef.current !== selection) return;
    setReady(false);
    setError(message);
  }, [selection]);

  function changeStatus(next: CaptureStatus) {
    statusRef.current = next;
    setStatus(next);
  }

  async function changeMode(next: TaskMediaKind) {
    if (next === mode || statusRef.current !== 'idle') return;
    setError(null);
    setShowMicSettings(false);
    if (next === 'video' && Platform.OS !== 'web' && !micPermission?.granted) {
      changeStatus('requesting');
      try {
        const permission = await requestMicPermission();
        if (!mounted.current) return;
        if (!permission.granted) {
          setShowMicSettings(!permission.canAskAgain);
          setError('Allow microphone access to record video with sound.');
          return;
        }
      } catch {
        if (mounted.current) setError('Unable to access the microphone.');
        return;
      } finally {
        if (mounted.current) changeStatus('idle');
      }
    }
    const nextSelection = { mode: next };
    selectionRef.current = nextSelection;
    setReady(false);
    setSelection(nextSelection);
  }

  async function capture() {
    if (!ready || statusRef.current !== 'idle') return;
    const camera = cameraRef.current;
    const browserCamera = browserCameraRef.current;
    let capturedUri: string | undefined;

    setError(null);
    setSeconds(0);
    changeStatus(mode === 'video' ? 'recording' : 'finishing');

    try {
      const id = randomUUID();
      const timestamp = recordCaptureTime(taskId, id);
      const location = capturePhotoLocation();
      let file: Pick<Extract<CapturedTaskMedia, { kind: 'photo' }>, 'uri' | 'format'> &
        { contentType?: string };

      if (mode === 'photo') {
        const photo = browserCamera
          ? await browserCamera.takePhoto()
          : await camera?.takePictureAsync({ quality: 0.8 });
        if (!photo) throw new Error('No photo was captured. Try again.');
        file = photo;
      } else if (browserCamera) {
        file = await browserCamera.record();
      } else {
        const video = await camera?.recordAsync({
          maxDuration: MAX_TASK_VIDEO_SECONDS,
          maxFileSize: MAX_TASK_VIDEO_BYTES - 256 * 1024,
          ...(Platform.OS === 'ios' ? { codec: 'avc1' as const } : {}),
        });
        if (!video) throw new Error('No video was recorded. Try again.');
        file = { uri: video.uri, contentType: taskVideoContentType(video.uri) };
      }

      capturedUri = file.uri;
      if (!mounted.current) return;
      changeStatus('finishing');
      if (!await timestamp) throw new Error('Unable to record the capture time. Check your connection and try again.');
      const captureLocation = await location;
      if (!mounted.current) return;

      const details = { id, uri: file.uri, location: captureLocation };
      onCapture(mode === 'video'
        ? { ...details, kind: mode, contentType: file.contentType ?? taskVideoContentType(file.uri) }
        : { ...details, kind: mode, format: file.format });
      capturedUri = undefined;
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'Unable to capture. Try again.');
    } finally {
      if (capturedUri) releaseTaskCapture(capturedUri);
      if (mounted.current) changeStatus('idle');
    }
  }

  function stop() {
    if (statusRef.current !== 'recording') return;
    changeStatus('finishing');
    if (browserCameraRef.current) browserCameraRef.current.stop();
    else cameraRef.current?.stopRecording();
  }

  const captureLabel = recording ? 'Stop recording' : mode === 'photo' ? 'Take photo' : 'Record video';
  const captureDisabled = !recording && (!ready || busy);

  return (
    <View style={styles.screen}>
      <View style={StyleSheet.absoluteFill}>
        {Platform.OS === 'web' ? (
          <TaskWebCamera
            key={mode}
            mode={mode}
            photoZoom={webPhotoZoom}
            ref={browserCameraRef}
            onReady={cameraReady}
            onError={cameraError}
          />
        ) : (
          <CameraView
            key={mode}
            ref={cameraRef}
            facing="back"
            mode={mode === 'photo' ? 'picture' : 'video'}
            zoom={mode === 'photo' ? nativeZoom : 0}
            enableTorch={torch}
            videoQuality="720p"
            videoBitrate={TASK_VIDEO_BITRATE}
            onCameraReady={cameraReady}
            onMountError={({ message }) => cameraError(message)}
            style={StyleSheet.absoluteFill}
          />
        )}
      </View>
      <SafeAreaView style={styles.controls} pointerEvents="box-none">
        <View style={styles.header}>
          <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={styles.control}>
            <Text style={styles.controlText}>Cancel</Text>
          </Pressable>
          {recording ? (
            <Text style={[styles.control, styles.recording]}>{`REC 0:${String(seconds).padStart(2, '0')}`}</Text>
          ) : null}
          {Platform.OS !== 'web' ? (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: torch }} disabled={!ready}
              onPress={() => setTorch((on) => !on)} style={styles.control}>
              <Text style={styles.controlText}>{torch ? 'Light on' : 'Light off'}</Text>
            </Pressable>
          ) : <View style={styles.headerSpacer} />}
        </View>
        <View style={styles.footer}>
          {error ? <Text accessibilityRole="alert" style={styles.message}>{error}</Text> : null}
          {!ready && !error ? <Text style={styles.message}>Starting camera…</Text> : null}
          {showMicSettings ? (
            <Pressable accessibilityRole="button" onPress={() => void Linking.openSettings()} style={styles.control}>
              <Text style={styles.controlText}>Open settings</Text>
            </Pressable>
          ) : null}
          <Text style={styles.message}>
            {mode === 'video' ? `Up to ${MAX_TASK_VIDEO_SECONDS} seconds · Hold steady` : 'Keep the work in frame'}
          </Text>
          {mode === 'photo' ? (
            <View style={styles.zoomControls}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Zoom out"
                disabled={zoomOutDisabled}
                onPress={() => setZoomStep((step) => Math.max(0, step - 1))}
                style={[styles.control, styles.zoomButton, zoomOutDisabled && styles.disabled]}>
                <Text style={styles.zoomButtonText}>−</Text>
              </Pressable>
              <Text accessibilityLiveRegion="polite" style={[styles.controlText, styles.zoomValue]}>{zoomLabel}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Zoom in"
                disabled={zoomInDisabled}
                onPress={() => setZoomStep((step) => Math.min(ZOOM_STEPS, step + 1))}
                style={[styles.control, styles.zoomButton, zoomInDisabled && styles.disabled]}>
                <Text style={styles.zoomButtonText}>+</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.modes}>
            {(['photo', 'video'] as const).map((option) => (
              <Pressable key={option} accessibilityRole="button" accessibilityState={{ selected: mode === option }}
                disabled={busy} onPress={() => void changeMode(option)}
                style={[styles.control, mode === option && styles.selected]}>
                <Text style={[styles.controlText, mode === option && styles.selectedText]}>
                  {option === 'photo' ? 'Photo' : 'Video'}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={captureLabel} disabled={captureDisabled}
            onPress={() => (recording ? stop() : void capture())}
            style={[styles.shutter, captureDisabled && styles.disabled]}>
            {status === 'finishing' || status === 'requesting' ? <ActivityIndicator color={Palette.ink} /> : (
              <View style={[styles.shutterInside, mode === 'video' && styles.videoShutter,
                recording && styles.stopShutter]} />
            )}
          </Pressable>
          <Text style={styles.controlText}>{captureLabel}</Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const cameraTouchStyle = Platform.OS === 'web' ? { touchAction: 'none' } as ViewStyle : undefined;
const backdrop = `${Palette.ink}E6`;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Palette.ink, ...cameraTouchStyle },
  controls: { flex: 1, justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  headerSpacer: { width: 74 },
  control: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 10,
    backgroundColor: backdrop, borderRadius: Radius.control },
  controlText: { color: Palette.surface, fontFamily: Fonts.sansBold, fontSize: 15, textAlign: 'center' },
  recording: { color: Palette.surface, backgroundColor: Palette.alert, fontFamily: Fonts.monoSemiBold },
  footer: { alignItems: 'center', gap: 8, padding: 12, backgroundColor: backdrop, borderRadius: Radius.control },
  message: { color: Palette.surface, fontFamily: Fonts.sans, fontSize: 15, textAlign: 'center' },
  zoomControls: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  zoomButton: { minWidth: 48, alignItems: 'center', borderWidth: 1, borderColor: Palette.line },
  zoomButtonText: { color: Palette.surface, fontFamily: Fonts.sansBold, fontSize: 20, lineHeight: 22 },
  zoomValue: { minWidth: 76, fontFamily: Fonts.monoSemiBold },
  modes: { flexDirection: 'row', gap: 6 },
  selected: { backgroundColor: Palette.safety },
  selectedText: { color: Palette.ink },
  shutter: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center',
    backgroundColor: Palette.surface },
  shutterInside: { width: 57, height: 57, borderRadius: 29, borderWidth: 2, borderColor: Palette.ink },
  videoShutter: { backgroundColor: Palette.alert, borderWidth: 0 },
  stopShutter: { width: 30, height: 30, borderRadius: 4 },
  disabled: { opacity: 0.6 },
});
