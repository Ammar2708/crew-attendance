import { useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  CheckmarkDraw,
  StatusStamp,
  ledgerControls,
} from '@/components/site-ledger-ui';
import { TaskCamera } from '@/components/task-camera';
import { TaskPhotoAudit } from '@/components/task-photo-audit';
import { TaskVideoPreview } from '@/components/task-video-preview';
import { Fonts, Palette, Radius } from '@/constants/theme';
import { useTask } from '@/hooks/use-tasks';
import { supabase } from '@/lib/supabase';
import { photoSubmissionErrorMessage } from '@/lib/task-photo-errors';
import {
  MAX_TASK_VIDEO_BYTES, releaseTaskCapture, taskMediaKind, taskMediaUploadMetadata,
  type CapturedTaskMedia, type TaskMediaKind,
} from '@/lib/task-media';
import {
  loadTaskPhotoDetails, type PhotoAudit, type PhotoLocation, type SavedTaskPhoto,
} from '@/lib/task-photos';

type TaskDetailScreenProps = {
  taskId: string;
  userId: string;
  isOwner: boolean;
};

type PermissionIssue = {
  canAskAgain: boolean;
};

function CompletedMedia({ taskId, isOwner }: { taskId: string; isOwner: boolean }) {
  const [media, setMedia] = useState<{ id: string; url?: string; kind: TaskMediaKind; audit?: PhotoAudit }[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      const { data, error } = await supabase.from('task_photos')
        .select('id, photo_url, source').eq('task_id', taskId).order('uploaded_at')
        .returns<SavedTaskPhoto[]>();
      if (error) throw error;
      const { urls, audits } = await loadTaskPhotoDetails(data, isOwner);
      if (current) setMedia(data.map((entry) => ({
        id: entry.id, url: urls.get(entry.photo_url), kind: taskMediaKind(entry.photo_url),
        audit: audits.get(entry.id),
      })));
    }
    void load().catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [attempt, isOwner, taskId]);

  if (failed) return (
    <Pressable accessibilityRole="button" onPress={() => {
      setFailed(false);
      setAttempt((value) => value + 1);
    }}>
      <Text style={styles.error}>Unable to load completion attachments. Try again</Text>
    </Pressable>
  );
  if (!media) return <ActivityIndicator color={Palette.safety} />;
  if (media.length === 0) return <Text style={styles.label}>No completion attachments</Text>;
  return (
    <View style={styles.previewSection}>
      <Text style={styles.attachedPhotosLabel}>Completion attachments</Text>
      <View style={styles.photoGrid}>
        {media.map((entry, index) => (
          <View key={entry.id} style={styles.savedPhoto}>
            {!entry.url ? (
              <Text style={styles.label}>{entry.kind === 'video' ? 'Video' : 'Photo'} unavailable</Text>
            ) : entry.kind === 'video' ? (
              <TaskVideoPreview uri={entry.url} label={`Play video ${index + 1}`} />
            ) : (
              <Image accessibilityLabel={`Completion photo ${index + 1}`}
                source={{ uri: entry.url }} style={styles.savedPhotoImage} />
            )}
            {entry.audit ? <TaskPhotoAudit audit={entry.audit} /> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

export function TaskDetailScreen({ taskId, userId, isOwner }: TaskDetailScreenProps) {
  const { task, isLoading, errorMessage: taskError, markCompleted } = useTask(taskId, userId, isOwner);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions({ get: Platform.OS !== 'web' });
  const captureUris = useRef(new Set<string>());
  const submissionInFlight = useRef(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [captures, setCaptures] = useState<CapturedTaskMedia[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [permissionIssue, setPermissionIssue] = useState<PermissionIssue | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [justCompleted, setJustCompleted] = useState(false);

  useEffect(() => {
    const uris = captureUris.current;
    return () => uris.forEach(releaseTaskCapture);
  }, []);

  async function openCamera() {
    setErrorMessage(null);
    setSuccessMessage(null);

    if (Platform.OS === 'web') {
      setIsCameraOpen(true);
      return;
    }

    try {
      const response = cameraPermission?.granted
        ? cameraPermission
        : await requestCameraPermission();
      if (!response.granted) {
        setPermissionIssue({ canAskAgain: response.canAskAgain });
        return;
      }

      setPermissionIssue(null);
      setIsCameraOpen(true);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to access the camera.');
    }
  }

  function addCapture(capture: CapturedTaskMedia) {
    captureUris.current.add(capture.uri);
    setCaptures((current) => [...current, capture]);
    setIsCameraOpen(false);
  }

  function removeCapture(capture: CapturedTaskMedia) {
    releaseTaskCapture(capture.uri);
    captureUris.current.delete(capture.uri);
    setCaptures((current) => current.filter((item) => item.id !== capture.id));
  }

  async function submitCaptures() {
    if (captures.length === 0 || !task || submissionInFlight.current) return;

    submissionInFlight.current = true;
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const rows: (PhotoLocation & { id: string; photo_url: string })[] = [];
      const bucket = supabase.storage.from('task-photos');

      for (const capture of captures) {
        let bytes: ArrayBuffer;
        if (Platform.OS === 'web') {
          const response = await fetch(capture.uri);
          if (!response.ok) throw new Error(`Unable to read the captured ${capture.kind}.`);
          bytes = await response.arrayBuffer();
        } else {
          const { File } = await import('expo-file-system');
          bytes = await new File(capture.uri).arrayBuffer();
        }
        if (bytes.byteLength === 0) throw new Error(`The captured ${capture.kind} is empty. Please take it again.`);
        if (capture.kind === 'video' && bytes.byteLength > MAX_TASK_VIDEO_BYTES) {
          throw new Error('One of the videos is too large. Remove it and record a shorter clip.');
        }

        const { contentType, extension } = taskMediaUploadMetadata(capture);
        const objectPath = `${task.id}/capture-${capture.id}.${extension}`;
        const { error: uploadError } = await bucket.upload(objectPath, bytes, { contentType });
        // A response can be lost after Storage has already saved the file.
        if (uploadError && !(await bucket.exists(objectPath)).data) throw uploadError;
        rows.push({ id: capture.id, photo_url: objectPath, ...capture.location });
      }

      const { error } = await supabase.rpc('submit_task_completion_photos', {
        p_task_id: task.id, p_photos: rows,
      });
      if (error) throw error;

      markCompleted();
      captureUris.current.forEach(releaseTaskCapture);
      captureUris.current.clear();
      setCaptures([]);
      setJustCompleted(true);
      setSuccessMessage('Task completed and attachments saved.');
    } catch (error) {
      setErrorMessage(photoSubmissionErrorMessage(error));
    } finally {
      submissionInFlight.current = false;
      setIsSubmitting(false);
    }
  }

  if (isCameraOpen) {
    return <TaskCamera taskId={taskId} onCapture={addCapture} onClose={() => setIsCameraOpen(false)} />;
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={({ pressed }) => pressed && styles.pressed}>
          <Text style={styles.back}>‹ Back</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Task details</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {isLoading ? (
          <ActivityIndicator color={Palette.safety} size="large" />
        ) : taskError || !task ? (
          <Text style={styles.error}>{taskError ?? 'Task not found.'}</Text>
        ) : (
          <View style={styles.card}>
            <View style={styles.titleRow}>
              <Text style={styles.title}>{task.title}</Text>
              <StatusStamp
                animate={justCompleted}
                key={`${task.status}-${justCompleted ? 'new' : 'loaded'}`}
                tone={task.status === 'completed' ? 'positive' : 'warning'}>
                {task.status}
              </StatusStamp>
            </View>
            <Text style={styles.label}>Site address</Text>
            <Text style={styles.address}>{task.site_address}</Text>
            {task.area ? <Text style={styles.address}>{`Area / Site: ${task.area}`}</Text> : null}
            {task.project_name ? <Text style={styles.address}>{`Project: ${task.project_name}`}</Text> : null}
            {task.due_date ? (
              <>
                <Text style={styles.label}>Due date</Text>
                <Text style={styles.dueDate}>{task.due_date}</Text>
              </>
            ) : null}

            {captures.length > 0 ? (
              <View style={styles.previewSection}>
                <Text style={styles.attachedPhotosLabel}>
                  {captures.length} {captures.length === 1 ? 'attachment' : 'attachments'}
                </Text>
                <View style={styles.photoGrid}>
                  {captures.map((capture, index) => (
                    <View key={capture.id} style={styles.photoTile}>
                      {capture.kind === 'video' ? (
                        <TaskVideoPreview uri={capture.uri} label={`Review video ${index + 1}`} />
                      ) : <Image accessibilityLabel={`Captured photo ${index + 1}`}
                        source={{ uri: capture.uri }} style={styles.photoThumbnail} />}
                      <Pressable
                        accessibilityLabel={`Remove ${capture.kind} ${index + 1}`}
                        accessibilityRole="button"
                        disabled={isSubmitting}
                        hitSlop={8}
                        onPress={() => removeCapture(capture)}
                        style={({ pressed }) => [
                          styles.removePhotoButton,
                          pressed && styles.pressed,
                        ]}>
                        <Text style={styles.removePhotoButtonText}>×</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
                <View style={styles.addPhotoActions}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={isSubmitting}
                    onPress={() => void openCamera()}
                    style={[styles.primaryButton, styles.addPhotoButton]}>
                    <Text style={styles.primaryButtonText}>Add photo or video</Text>
                  </Pressable>
                </View>
                <Pressable
                  accessibilityRole="button"
                  disabled={isSubmitting}
                  onPress={() => void submitCaptures()}
                  style={[
                    styles.primaryButton,
                    styles.submitButton,
                    isSubmitting && styles.disabled,
                  ]}>
                  {isSubmitting ? (
                    <ActivityIndicator color={Palette.ink} />
                  ) : (
                    <Text style={styles.primaryButtonText}>
                      Submit and complete task
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : task.status === 'completed' ? (
              <>
                <View style={styles.completedMessage}>
                  <CheckmarkDraw animate={justCompleted} />
                  <Text style={styles.completedMessageText}>This task is completed.</Text>
                </View>
                <CompletedMedia taskId={task.id} isOwner={isOwner} />
              </>
            ) : (
              <View style={styles.photoSourceActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void openCamera()}
                  style={[styles.primaryButton, styles.photoSourceButton]}>
                  <Text style={styles.primaryButtonText}>Open camera</Text>
                </Pressable>
              </View>
            )}

            {permissionIssue ? (
              <View style={styles.notice}>
                <Text style={styles.error}>
                  Camera permission is required to capture photos or videos.
                </Text>
                <Pressable
                  onPress={() =>
                    void (permissionIssue.canAskAgain ? openCamera() : Linking.openSettings())
                  }>
                  <Text style={styles.settingsLink}>
                    {permissionIssue.canAskAgain ? 'Try again' : 'Open settings'}
                  </Text>
                </Pressable>
              </View>
            ) : null}
            {errorMessage ? <Text style={styles.error}>{errorMessage}</Text> : null}
            {successMessage ? <Text style={styles.success}>{successMessage}</Text> : null}
          </View>
        )}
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
  content: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 24, paddingVertical: 32 },
  card: {
    width: '100%',
    maxWidth: 760,
    backgroundColor: Palette.surface,
    borderTopColor: Palette.ink,
    borderTopWidth: 2,
    borderBottomColor: Palette.line,
    borderBottomWidth: 1,
    padding: 24,
  },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  title: { flex: 1, color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 27, lineHeight: 34 },
  label: { color: Palette.steel, fontFamily: Fonts.sansMedium, fontSize: 13, marginTop: 24 },
  address: { color: Palette.ink, fontFamily: Fonts.sans, fontSize: 16, lineHeight: 24, marginTop: 5 },
  dueDate: { color: Palette.ink, fontFamily: Fonts.mono, fontSize: 15, lineHeight: 24, marginTop: 5 },
  primaryButton: { ...ledgerControls.primary, flex: 1, marginTop: 28 },
  primaryButtonText: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 16 },
  photoSourceActions: { gap: 12, marginTop: 28 },
  photoSourceButton: { flex: 0, marginTop: 0 },
  previewSection: { width: '100%', alignSelf: 'center', marginTop: 24 },
  attachedPhotosLabel: {
    color: Palette.ink,
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14,
    marginBottom: 10,
  },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  savedPhoto: { width: 160, maxWidth: '100%', gap: 4 },
  savedPhotoImage: { width: '100%', aspectRatio: 4 / 3, borderRadius: Radius.control },
  photoTile: {
    position: 'relative',
    width: '31%',
    minWidth: 84,
    aspectRatio: 1,
    borderRadius: Radius.control,
    overflow: 'hidden',
    backgroundColor: Palette.line,
  },
  photoThumbnail: { width: '100%', height: '100%' },
  removePhotoButton: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: `${Palette.ink}E6`,
  },
  removePhotoButtonText: {
    color: Palette.surface,
    fontFamily: Fonts.sansBold,
    fontSize: 22,
    lineHeight: 24,
  },
  addPhotoActions: { flexDirection: 'row', gap: 12, marginTop: 12 },
  addPhotoButton: { marginTop: 0 },
  submitButton: { flex: 0, marginTop: 12 },
  notice: { alignItems: 'center', gap: 8, marginTop: 18 },
  error: { color: Palette.alert, fontFamily: Fonts.sans, fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 16 },
  success: { color: Palette.onSite, fontFamily: Fonts.sansMedium, fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 16 },
  settingsLink: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 14 },
  completedMessage: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderColor: Palette.onSite,
    borderWidth: 1,
    padding: 16,
    marginTop: 28,
  },
  completedMessageText: { color: Palette.onSite, fontFamily: Fonts.sansSemiBold, fontSize: 14 },
  disabled: { opacity: 0.6 },
  pressed: { opacity: 0.65 },
});
