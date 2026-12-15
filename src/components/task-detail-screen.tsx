import { CameraView, type CameraCapturedPicture, useCameraPermissions } from 'expo-camera';
import { randomUUID } from 'expo-crypto';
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
import { TaskPhotoAudit } from '@/components/task-photo-audit';
import { Fonts, Palette, Radius } from '@/constants/theme';
import { useTask } from '@/hooks/use-tasks';
import { supabase } from '@/lib/supabase';
import { photoSubmissionErrorMessage } from '@/lib/task-photo-errors';
import { capturePhotoLocation } from '@/lib/task-photo-location';
import {
  loadTaskPhotoDetails, type PhotoAudit, type PhotoLocation, type SavedTaskPhoto,
} from '@/lib/task-photos';

type TaskDetailScreenProps = {
  taskId: string;
  userId: string;
  isOwner: boolean;
};

type SelectedPhoto = {
  id: string;
  uri: string;
  location: PhotoLocation;
  format?: CameraCapturedPicture['format'];
  contentType?: string;
};

type PermissionIssue = {
  canAskAgain: boolean;
};

const IMAGE_MIME_TYPE_BY_EXTENSION: Record<string, string> = {
  avif: 'image/avif',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function getUploadMetadata(photo: SelectedPhoto) {
  const uriExtension = photo.uri.split(/[?#]/, 1)[0].match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const mimeExtension = Object.entries(IMAGE_MIME_TYPE_BY_EXTENSION).find(
    ([, mimeType]) => mimeType === photo.contentType,
  )?.[0];
  const extension =
    photo.format ||
    mimeExtension ||
    (uriExtension && IMAGE_MIME_TYPE_BY_EXTENSION[uriExtension] ? uriExtension : null) ||
    'jpg';

  return {
    extension,
    contentType: IMAGE_MIME_TYPE_BY_EXTENSION[extension] ?? 'image/jpeg',
  };
}

function CompletedPhotos({ taskId, isOwner }: { taskId: string; isOwner: boolean }) {
  const [photos, setPhotos] = useState<{ id: string; url?: string; audit?: PhotoAudit }[]>();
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
      if (current) setPhotos(data.map((photo) => ({
        id: photo.id, url: urls.get(photo.photo_url), audit: audits.get(photo.id),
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
      <Text style={styles.error}>Unable to load completion photos. Try again</Text>
    </Pressable>
  );
  if (!photos) return <ActivityIndicator color={Palette.safety} />;
  if (photos.length === 0) return <Text style={styles.label}>No completion photos</Text>;
  return (
    <View style={styles.previewSection}>
      <Text style={styles.attachedPhotosLabel}>Completion photos</Text>
      <View style={styles.photoGrid}>
        {photos.map((photo, index) => (
          <View key={photo.id} style={styles.savedPhoto}>
            {photo.url ? (
              <Image accessibilityLabel={`Completion photo ${index + 1}`}
                source={{ uri: photo.url }} style={styles.savedPhotoImage} />
            ) : <Text style={styles.label}>Photo unavailable</Text>}
            {photo.audit ? <TaskPhotoAudit audit={photo.audit} /> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

export function TaskDetailScreen({ taskId, userId, isOwner }: TaskDetailScreenProps) {
  const { task, isLoading, errorMessage: taskError, markCompleted } = useTask(taskId, userId, isOwner);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [permissionIssue, setPermissionIssue] = useState<PermissionIssue | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [justCompleted, setJustCompleted] = useState(false);

  async function openCamera() {
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = cameraPermission?.granted
        ? cameraPermission
        : await requestCameraPermission();
      if (!response.granted) {
        setPermissionIssue({ canAskAgain: response.canAskAgain });
        return;
      }

      setPermissionIssue(null);
      setIsCameraReady(false);
      setIsCameraOpen(true);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to access the camera.');
    }
  }

  async function capturePhoto() {
    if (!cameraRef.current || !isCameraReady || isCapturing) return;

    setIsCapturing(true);
    setErrorMessage(null);

    const controller = new AbortController();
    const stampTimeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const id = randomUUID();
      const stamp = Promise.resolve(supabase.rpc('begin_task_photo_capture', {
        p_task_id: taskId, p_photo_id: id,
      }).abortSignal(controller.signal)).catch(() => ({ error: true }));
      const location = capturePhotoLocation();
      const capturedPhoto = await cameraRef.current.takePictureAsync({ quality: 0.8 });
      const { error } = await stamp;
      if (error) throw new Error('Unable to record the capture time. Check your connection and retake the photo.');
      const capturedLocation = await location;
      setPhotos((current) => [
        ...current,
        {
          id,
          uri: capturedPhoto.uri,
          location: capturedLocation,
          format: capturedPhoto.format,
        },
      ]);
      setIsCameraOpen(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to take the photo.');
      setIsCameraOpen(false);
    } finally {
      clearTimeout(stampTimeout);
      setIsCapturing(false);
    }
  }

  function removePhoto(photoId: string) {
    setPhotos((current) => current.filter((item) => item.id !== photoId));
  }

  async function submitPhotos() {
    if (photos.length === 0 || !task || isSubmitting) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const photoRows: (PhotoLocation & { id: string; photo_url: string })[] = [];

      for (const photo of photos) {
        let photoData: ArrayBuffer;
        if (Platform.OS === 'web') {
          const response = await fetch(photo.uri);
          if (!response.ok) throw new Error('Unable to read one of the captured photos.');
          photoData = await response.arrayBuffer();
        } else {
          const { File } = await import('expo-file-system');
          photoData = await new File(photo.uri).arrayBuffer();
        }
        if (photoData.byteLength === 0) throw new Error('The captured photo is empty. Please take it again.');

        const metadata = getUploadMetadata(photo);
        const contentType = photo.contentType || metadata.contentType;
        const extension = metadata.extension;
        const filename = `capture-${photo.id}.${extension}`;
        const objectPath = `${task.id}/${filename}`;
        const bucket = supabase.storage.from('task-photos');
        const { error: uploadError } = await bucket.upload(objectPath, photoData, { contentType });
        // A response can be lost after Storage has already saved the file.
        if (uploadError && !(await bucket.exists(objectPath)).data) throw uploadError;
        photoRows.push({ id: photo.id, photo_url: objectPath, ...photo.location });
      }

      const { error: photoError } = await supabase.rpc('submit_task_completion_photos', {
        p_task_id: task.id, p_photos: photoRows,
      });
      if (photoError) throw photoError;

      markCompleted();
      const submittedPhotoCount = photos.length;
      setPhotos([]);
      setJustCompleted(true);
      setSuccessMessage(
        `${submittedPhotoCount} ${submittedPhotoCount === 1 ? 'photo' : 'photos'} submitted and task marked completed.`,
      );
    } catch (error) {
      setErrorMessage(photoSubmissionErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isCameraOpen) {
    return (
      <View style={styles.cameraScreen}>
        <CameraView
          facing="back"
          mode="picture"
          onCameraReady={() => setIsCameraReady(true)}
          onMountError={({ message }) => {
            setErrorMessage(message);
            setIsCameraOpen(false);
          }}
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView style={styles.cameraControls}>
          <Pressable disabled={isCapturing} onPress={() => setIsCameraOpen(false)} style={styles.cameraCancel}>
            <Text style={styles.cameraCancelText}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Take photo"
            accessibilityRole="button"
            disabled={!isCameraReady || isCapturing}
            onPress={() => void capturePhoto()}
            style={[styles.shutter, (!isCameraReady || isCapturing) && styles.disabled]}>
            {isCapturing ? <ActivityIndicator color={Palette.ink} /> : <View style={styles.shutterInner} />}
          </Pressable>
          <View style={styles.cameraControlSpacer} />
        </SafeAreaView>
      </View>
    );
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

            {photos.length > 0 ? (
              <View style={styles.previewSection}>
                <Text style={styles.attachedPhotosLabel}>
                  {photos.length} {photos.length === 1 ? 'photo' : 'photos'} attached
                </Text>
                <View style={styles.photoGrid}>
                  {photos.map((photo, index) => (
                    <View key={photo.id} style={styles.photoTile}>
                      <Image source={{ uri: photo.uri }} style={styles.photoThumbnail} />
                      <Pressable
                        accessibilityLabel={`Remove photo ${index + 1}`}
                        accessibilityRole="button"
                        disabled={isSubmitting}
                        hitSlop={8}
                        onPress={() => removePhoto(photo.id)}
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
                    disabled={isSubmitting}
                    onPress={() => void openCamera()}
                    style={[styles.primaryButton, styles.addPhotoButton]}>
                    <Text style={styles.primaryButtonText}>Take photo</Text>
                  </Pressable>
                </View>
                <Pressable
                  disabled={isSubmitting}
                  onPress={() => void submitPhotos()}
                  style={[
                    styles.primaryButton,
                    styles.submitButton,
                    isSubmitting && styles.disabled,
                  ]}>
                  {isSubmitting ? (
                    <ActivityIndicator color={Palette.ink} />
                  ) : (
                    <Text style={styles.primaryButtonText}>
                      Submit {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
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
                <CompletedPhotos taskId={task.id} isOwner={isOwner} />
              </>
            ) : (
              <View style={styles.photoSourceActions}>
                <Pressable
                  onPress={() => void openCamera()}
                  style={[styles.primaryButton, styles.photoSourceButton]}>
                  <Text style={styles.primaryButtonText}>Take photo</Text>
                </Pressable>
              </View>
            )}

            {permissionIssue ? (
              <View style={styles.notice}>
                <Text style={styles.error}>
                  Camera permission is required to photograph this task.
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
  cameraScreen: { flex: 1, backgroundColor: Palette.ink },
  cameraControls: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingHorizontal: 28, paddingBottom: 28 },
  cameraCancel: { width: 72, paddingVertical: 12 },
  cameraCancelText: { color: Palette.surface, fontFamily: Fonts.sansBold, fontSize: 16 },
  cameraControlSpacer: { width: 72 },
  shutter: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center', backgroundColor: Palette.surface },
  shutterInner: { width: 62, height: 62, borderRadius: 31, borderWidth: 3, borderColor: Palette.ink },
});
