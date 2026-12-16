import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  ActivityIndicator,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { groupCompletedTasksByDate } from '@/lib/completed-task-dates';

import { LocationLink } from '@/components/location-link';
import { TaskPhotoAudit } from '@/components/task-photo-audit';
import { TaskVideoPreview } from '@/components/task-video-preview';
import {
  FolderToggle,
  LedgerPressable,
  StatusStamp,
  ledgerControls,
} from '@/components/site-ledger-ui';
import { Fonts, Layout, Palette, Radius } from '@/constants/theme';
import { useAttendanceReport } from '@/hooks/use-attendance-report';
import {
  BUSINESS_TIMEZONE,
  formatBusinessDateKey,
  getBusinessDateKey,
  addDaysToDateKey,
  LATE_GRACE_MINUTES,
  WORK_START_HOUR,
} from '@/lib/work-hours';
import type {
  AttendanceReport,
  ReportCompletedTask,
  ReportCompletedTaskPhoto,
  ReportDay,
  ReportView,
} from '@/types/reports';
import type { File as ExpoFile } from 'expo-file-system';

function formatTime(value: string | null) {
  if (!value) return '—';
  return new Date(value).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: BUSINESS_TIMEZONE,
  });
}

async function downloadAttachmentInBrowser(url: string, attachmentId: string) {
  const pathname = new URL(url).pathname;
  const extension = pathname.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const supportedExtension = extension && ['avif', 'heic', 'heif', 'jpeg', 'jpg', 'png', 'webp', 'mp4', 'mov', 'webm'].includes(extension)
    ? extension
    : 'jpg';
  const response = await fetch(url);
  if (!response.ok) throw new Error('Unable to download the attachment.');

  const blob = await response.blob();
  const downloadUrl = window.URL.createObjectURL(blob);
  const downloadLink = document.createElement('a');
  downloadLink.href = downloadUrl;
  downloadLink.download = `completion-${attachmentId}-${Date.now()}.${supportedExtension}`;
  document.body.appendChild(downloadLink);
  downloadLink.click();
  downloadLink.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 1000);
}

function ViewToggle({ value, onChange }: { value: ReportView; onChange: (view: ReportView) => void }) {
  return (
    <FolderToggle
      onChange={onChange}
      options={[
        { value: 'weekly', label: 'Weekly' },
        { value: 'monthly', label: 'Monthly' },
        { value: 'yearly', label: 'Yearly' },
      ]}
      value={value}
    />
  );
}

function Summary({ report }: { report: AttendanceReport }) {
  const attendanceMetrics = [
    { label: 'Days present', value: String(report.daysPresent) },
    { label: 'Total hours', value: report.totalHours.toFixed(1) },
    { label: 'Regular hours', value: report.regularHours.toFixed(1) },
    { label: 'Overtime hours', value: report.overtimeHours.toFixed(1) },
    ...(report.unpaidLunchHours > 0 ? [{ label: 'Unpaid lunch hours', value: report.unpaidLunchHours.toFixed(2) }] : []),
    { label: 'Late arrivals', value: String(report.lateArrivalCount) },
    { label: 'Absences', value: String(report.absenceCount) },
  ];
  const taskMetrics = [
    { label: 'Assigned', value: String(report.totalAssigned) },
    { label: 'Completed', value: String(report.totalCompleted) },
    { label: 'Completion rate', value: `${Math.round(report.completionRate)}%` },
  ];

  return (
    <>
      <Text style={styles.sectionTitle}>Attendance summary</Text>
      <View style={styles.summaryGrid}>
        {attendanceMetrics.map((metric) => (
          <View key={metric.label} style={styles.summaryCard}>
            <Text style={styles.summaryValue}>{metric.value}</Text>
            <Text style={styles.summaryLabel}>{metric.label}</Text>
          </View>
        ))}
      </View>

      <Text style={styles.sectionTitle}>Tasks</Text>
      <View style={styles.summaryGrid}>
        {taskMetrics.map((metric) => (
          <View key={metric.label} style={styles.summaryCard}>
            <Text style={styles.summaryValue}>{metric.value}</Text>
            <Text style={styles.summaryLabel}>{metric.label}</Text>
          </View>
        ))}
      </View>

    </>
  );
}

function CompletedTasksSection({
  tasks,
  onOpenPhoto,
}: {
  tasks: ReportCompletedTask[];
  onOpenPhoto: (task: ReportCompletedTask, photo: ReportCompletedTaskPhoto) => void;
}) {
  return (
    <View>
      <Text style={styles.sectionTitle}>Completed tasks</Text>
      {tasks.length === 0 ? (
        <Text style={styles.noCompletedTasks}>No tasks were completed in this period.</Text>
      ) : (
        <View style={styles.completedTaskList}>
          {groupCompletedTasksByDate(tasks, BUSINESS_TIMEZONE).map((group) => (
            <View key={group.date} style={styles.completedDateGroup}>
              <Text style={styles.completedDateHeading}>
                {group.date === 'unknown' ? 'Completion date unavailable' : formatBusinessDateKey(group.date, {
                  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
                })}
                {' - '}{group.tasks.length} {group.tasks.length === 1 ? 'task' : 'tasks'}
              </Text>
              {group.tasks.map((task) => (
                <View key={task.id} style={styles.completedTaskCard}>
                  <View>
                    <Text style={styles.completedTaskTitle}>{task.title}</Text>
                    <Text style={styles.completedTaskAddress}>{task.siteAddress}</Text>
                  </View>
                  {task.photos.length > 0 ? (
                    <View style={styles.taskPhotoGrid}>
                      {task.photos.map((photo, index) => (
                        <View key={photo.id} style={styles.thumbnailColumn}>
                          {photo.url && photo.kind === 'video' ? (
                            <TaskVideoPreview uri={photo.url} label={`Play video ${index + 1}`} />
                          ) : photo.url ? (
                            <LedgerPressable
                              accessibilityHint={`Opens completion photo ${index + 1} for ${task.title}`}
                              accessibilityRole="button"
                              onPress={() => onOpenPhoto(task, photo)}
                              style={styles.thumbnailButton}>
                              <Image
                                accessibilityLabel={`Completion photo ${index + 1} for ${task.title}`}
                                contentFit="cover"
                                source={{ uri: photo.url }}
                                style={styles.thumbnail}
                                transition={150}
                              />
                            </LedgerPressable>
                          ) : (
                            <View style={styles.photoUnavailable}>
                              <Text style={styles.photoUnavailableText}>{photo.kind === 'video' ? 'Video' : 'Photo'} unavailable</Text>
                            </View>
                          )}
                          {Platform.OS === 'web' && photo.url ? (
                            <Pressable
                              accessibilityLabel={`Download completion ${photo.kind} ${index + 1} for ${task.title}`}
                              accessibilityRole="button"
                              onPress={() => {
                                void downloadAttachmentInBrowser(photo.url!, photo.id).catch(() => {
                                  Alert.alert('Download failed', 'Unable to save this attachment. Please try again.');
                                });
                              }}
                              style={({ pressed }) => [styles.webDownloadButton, pressed && styles.pressed]}>
                              <Text style={styles.webDownloadButtonText}>Download</Text>
                            </Pressable>
                          ) : null}
                          {photo.audit ? <TaskPhotoAudit audit={photo.audit} /> : null}
                          {photo.source === 'gallery' ? (
                            <Text style={styles.photoSourceLabel}>Gallery</Text>
                          ) : null}
                        </View>
                      ))}
                </View>
              ) : (
                <Text style={styles.noTaskPhotos}>No completion attachments</Text>
              )}
            </View>
              ))}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

type ActivePhoto = {
  taskTitle: string;
  photo: ReportCompletedTaskPhoto;
};

function PhotoLightbox({
  activePhoto,
  onClose,
}: {
  activePhoto: ActivePhoto | null;
  onClose: () => void;
}) {
  const [isSaving, setIsSaving] = useState(false);

  async function savePhoto() {
    const url = activePhoto?.photo.url;
    if (!url || isSaving) return;

    setIsSaving(true);
    let downloadedFile: ExpoFile | null = null;
    try {
      const pathname = new URL(url).pathname;
      const extension = pathname.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
      const supportedExtension = extension && ['avif', 'heic', 'heif', 'jpeg', 'jpg', 'png', 'webp'].includes(extension)
        ? extension
        : 'jpg';
      const filename = `completion-${activePhoto.photo.id}-${Date.now()}.${supportedExtension}`;

      if (Platform.OS === 'web') {
        await downloadAttachmentInBrowser(url, activePhoto.photo.id);
        return;
      }

      const [{ File, Paths }, { Asset, requestPermissionsAsync }] = await Promise.all([
        import('expo-file-system'),
        import('expo-media-library'),
      ]);
      const permission = await requestPermissionsAsync(true, ['photo']);
      if (!permission.granted) {
        Alert.alert('Permission needed', 'Allow photo access to save this picture to your library.');
        return;
      }

      downloadedFile = await File.downloadFileAsync(url, new File(Paths.cache, filename));
      await Asset.create(downloadedFile.uri);
      Alert.alert('Photo saved', 'The picture was saved to your photo library.');
    } catch {
      Alert.alert('Download failed', 'Unable to save this picture. Please try again.');
    } finally {
      if (downloadedFile) {
        try {
          await downloadedFile.delete();
        } catch {
          // A cache cleanup failure should not undo a successful save.
        }
      }
      setIsSaving(false);
    }
  }

  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      presentationStyle="overFullScreen"
      transparent
      visible={Boolean(activePhoto?.photo.url)}>
      <View style={styles.lightboxBackdrop}>
        <SafeAreaView style={styles.lightboxSafeArea}>
          <View style={styles.lightboxHeader}>
            <Text numberOfLines={1} style={styles.lightboxTitle}>
              {activePhoto?.taskTitle}
            </Text>
            <Pressable
              accessibilityLabel="Close photo"
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}>
              <Text style={styles.closeButtonText}>Close</Text>
            </Pressable>
          </View>
          {activePhoto?.photo.url ? (
            <>
              <Image
                accessibilityLabel={`Completion photo for ${activePhoto.taskTitle}`}
                contentFit="contain"
                source={{ uri: activePhoto.photo.url }}
                style={styles.lightboxImage}
                transition={150}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={Platform.OS === 'web' ? 'Download picture' : 'Download picture to photo library'}
                disabled={isSaving}
                onPress={() => void savePhoto()}
                style={({ pressed }) => [styles.downloadButton, (pressed || isSaving) && styles.pressed]}>
                {isSaving ? <ActivityIndicator color={Palette.ink} /> : null}
                <Text style={styles.downloadButtonText}>{isSaving ? 'Saving…' : 'Download picture'}</Text>
              </Pressable>
            </>
          ) : null}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function getDayStatus(day: ReportDay) {
  if (day.isPresent) return day.isLate ? 'Late' : 'On time';
  return day.isWeekday ? 'Absent' : 'Weekend';
}

function DayRow({ day }: { day: ReportDay }) {
  const status = getDayStatus(day);
  const isNegative = status === 'Late' || status === 'Absent';
  const isPositive = status === 'On time';

  return (
    <View style={styles.dayCard}>
      <View style={styles.dayHeader}>
        <View>
          <Text style={styles.dayName}>
            {formatBusinessDateKey(day.date, { weekday: 'long' })}
          </Text>
          <Text style={styles.dayDate}>
            {formatBusinessDateKey(day.date, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
          </Text>
        </View>
        <StatusStamp tone={isNegative ? 'negative' : isPositive ? 'positive' : 'neutral'}>
          {status}
        </StatusStamp>
      </View>

      <View style={styles.dayDetails}>
        <View style={styles.dayDetail}>
          <Text style={styles.detailLabel}>Clock in</Text>
          <View style={styles.timeAndLocation}>
            <Text style={styles.timeValue}>{formatTime(day.clockInTime)}</Text>
            <LocationLink
              latitude={day.clockInLocation?.latitude}
              longitude={day.clockInLocation?.longitude}
            />
          </View>
        </View>
        <View style={styles.dayDetail}>
          <Text style={styles.detailLabel}>Clock out</Text>
          <View style={styles.timeAndLocation}>
            <Text style={styles.timeValue}>{formatTime(day.clockOutTime)}</Text>
            <LocationLink
              latitude={day.clockOutLocation?.latitude}
              longitude={day.clockOutLocation?.longitude}
            />
          </View>
        </View>
        <View style={styles.dayDetail}>
          <Text style={styles.detailLabel}>Total hours</Text>
          <Text style={styles.detailValue}>{day.totalHours.toFixed(1)}</Text>
        </View>
        <View style={styles.dayDetail}>
          <Text style={styles.detailLabel}>Regular hours</Text>
          <Text style={styles.detailValue}>{day.regularHours.toFixed(1)}</Text>
        </View>
        <View style={styles.dayDetail}>
          <Text style={styles.detailLabel}>Overtime hours</Text>
          <Text style={styles.detailValue}>{day.overtimeHours.toFixed(1)}</Text>
        </View>
        {day.unpaidLunchHours > 0 ? (
          <View style={styles.dayDetail}>
            <Text style={styles.detailLabel}>Unpaid lunch hours</Text>
            <Text style={styles.detailValue}>{day.unpaidLunchHours.toFixed(2)}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function AttendanceReportScreen({ employeeId, isOwner }: { employeeId: string; isOwner: boolean }) {
  const [view, setView] = useState<ReportView>('weekly');
  const [anchorDate, setAnchorDate] = useState(() => getBusinessDateKey(new Date()));
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [activePhoto, setActivePhoto] = useState<ActivePhoto | null>(null);
  const { report, isLoading, errorMessage, reload } = useAttendanceReport(employeeId, view, anchorDate, isOwner);

  function movePeriod(direction: number) {
    const [year, month] = anchorDate.split('-').map(Number);
    const next = view === 'weekly' ? addDaysToDateKey(anchorDate, direction * 7)
      : new Date(Date.UTC(year + (view === 'yearly' ? direction : 0), month - 1 + (view === 'monthly' ? direction : 0), 1, 12)).toISOString().slice(0, 10);
    const today = getBusinessDateKey(new Date());
    setAnchorDate(next > today ? today : next);
  }

  async function exportReport() {
    if (!report || isExporting) return;
    setExportError(null);
    setIsExporting(true);
    try {
      const { downloadAttendanceReport } = await import('@/lib/report-export');
      await downloadAttendanceReport(report, isOwner);
    } catch (error) {
      console.error('Unable to generate or download the attendance report PDF.', error);
      setExportError('Could not download the attendance report PDF. Please try again.');
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={({ pressed }) => pressed && styles.pressed}>
          <Text style={styles.back}>‹ Back</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Report</Text>
        <View style={styles.headerSpacer} />
      </View>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={Palette.safety} size="large" />
        </View>
      ) : errorMessage || !report ? (
        <View style={styles.center}>
          <Text accessibilityRole="alert" style={styles.error}>
            {errorMessage ?? 'Unable to load this report.'}
          </Text>
          <Pressable onPress={() => void reload()} style={styles.retryButton}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          contentContainerStyle={styles.list}
          data={report.days}
          keyExtractor={(day) => day.date}
          ListHeaderComponent={
            <View>
              <Text style={styles.employeeName}>{report.employee.full_name}</Text>
              <Text style={styles.period}>{report.periodLabel}</Text>
              <Text style={styles.reportNote}>
                Late means after {WORK_START_HOUR}:00 AM
                {LATE_GRACE_MINUTES > 0 ? ` plus ${LATE_GRACE_MINUTES} minutes` : ''}. Current periods run up to today. Times use {BUSINESS_TIMEZONE}.
              </Text>
              <ViewToggle onChange={setView} value={view} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginVertical: 16 }}>
                <Pressable accessibilityRole="button" onPress={() => movePeriod(-1)} style={styles.retryButton}><Text style={styles.retryText}>Previous {view === 'weekly' ? 'week' : view === 'monthly' ? 'month' : 'year'}</Text></Pressable>
                <Pressable accessibilityRole="button" onPress={() => movePeriod(1)} style={styles.retryButton}><Text style={styles.retryText}>Next</Text></Pressable>
                <Pressable accessibilityRole="button" onPress={() => setAnchorDate(getBusinessDateKey(new Date()))} style={styles.retryButton}><Text style={styles.retryText}>Current</Text></Pressable>
                <Pressable accessibilityRole="button" disabled={isExporting} onPress={() => void exportReport()} style={styles.retryButton}><Text style={styles.retryText}>{isExporting ? 'Preparing PDF…' : 'Download PDF'}</Text></Pressable>
              </View>
              {exportError ? <Text accessibilityRole="alert" style={styles.error}>{exportError}</Text> : null}
              <Summary report={report} />
              <CompletedTasksSection
                onOpenPhoto={(task, photo) => setActivePhoto({ taskTitle: task.title, photo })}
                tasks={report.completedTasks}
              />
              <Text style={styles.breakdownTitle}>Day-by-day</Text>
            </View>
          }
          renderItem={({ item }) => <DayRow day={item} />}
        />
      )}
      <PhotoLightbox activePhoto={activePhoto} onClose={() => setActivePhoto(null)} />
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
  list: {
    width: '100%',
    maxWidth: Layout.content,
    alignSelf: 'center',
    padding: 20,
    paddingBottom: 48,
    gap: 0,
  },
  employeeName: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 27 },
  period: { color: Palette.ink, fontFamily: Fonts.mono, fontSize: 13, marginTop: 5 },
  reportNote: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 12, lineHeight: 18, marginTop: 8 },
  sectionTitle: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 19, marginTop: 28, marginBottom: 10 },
  breakdownTitle: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 19, marginTop: 30, marginBottom: 2, borderBottomColor: Palette.ink, borderBottomWidth: 2, paddingBottom: 9 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', borderTopColor: Palette.line, borderTopWidth: 1 },
  summaryCard: {
    minWidth: 136,
    flexGrow: 1,
    flexBasis: '30%',
    backgroundColor: Palette.surface,
    borderBottomWidth: 1,
    borderBottomColor: Palette.line,
    padding: 15,
  },
  summaryValue: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 24 },
  summaryLabel: { color: Palette.steel, fontFamily: Fonts.sansMedium, fontSize: 12, marginTop: 4 },
  noCompletedTasks: {
    color: Palette.steel,
    fontFamily: Fonts.sans,
    fontSize: 14,
    lineHeight: 20,
    backgroundColor: Palette.surface,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: Palette.line,
    padding: 16,
  },
  completedDateGroup: { gap: 12 },
  completedDateHeading: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 15, marginTop: 16 },
  completedTaskList: { borderTopColor: Palette.line, borderTopWidth: 1 },
  completedTaskCard: {
    backgroundColor: Palette.surface,
    borderBottomWidth: 1,
    borderBottomColor: Palette.line,
    padding: 12,
  },
  taskPhotoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  thumbnailButton: { borderRadius: Radius.control, overflow: 'hidden' },
  thumbnailColumn: { width: 144, gap: 5 },
  webDownloadButton: { alignItems: 'center', backgroundColor: Palette.paper, marginTop: 4, paddingHorizontal: 10, paddingVertical: 6 },
  webDownloadButtonText: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 11 },
  thumbnail: { width: '100%', height: 96, backgroundColor: Palette.line },
  photoSourceLabel: { color: Palette.steel, fontFamily: Fonts.sansMedium, fontSize: 10 },
  photoUnavailable: {
    width: '100%',
    height: 96,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.control,
    backgroundColor: Palette.paper,
    padding: 8,
  },
  photoUnavailableText: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 11, lineHeight: 15, textAlign: 'center' },
  noTaskPhotos: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 12, marginTop: 10 },
  completedTaskTitle: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 16 },
  completedTaskAddress: { color: Palette.steel, fontFamily: Fonts.sans, fontSize: 13, lineHeight: 18, marginTop: 5 },
  dayCard: {
    backgroundColor: Palette.surface,
    borderBottomWidth: 1,
    borderBottomColor: Palette.line,
    padding: 16,
  },
  dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  dayName: { color: Palette.ink, fontFamily: Fonts.sansSemiBold, fontSize: 16 },
  dayDate: { color: Palette.steel, fontFamily: Fonts.mono, fontSize: 12, marginTop: 3 },
  dayDetails: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 16 },
  dayDetail: { minWidth: 110, flexGrow: 1, flexBasis: '17%' },
  detailLabel: { color: Palette.steel, fontFamily: Fonts.sansMedium, fontSize: 11 },
  detailValue: { color: Palette.ink, fontFamily: Fonts.monoSemiBold, fontSize: 14, marginTop: 4 },
  timeAndLocation: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  timeValue: { color: Palette.ink, fontFamily: Fonts.monoSemiBold, fontSize: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  error: { color: Palette.alert, fontFamily: Fonts.sans, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  retryButton: {
    ...ledgerControls.primary,
    marginTop: 16,
  },
  retryText: { color: Palette.ink, fontFamily: Fonts.sansBold },
  lightboxBackdrop: { flex: 1, backgroundColor: `${Palette.ink}F5` },
  lightboxSafeArea: { flex: 1 },
  lightboxHeader: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: 20,
  },
  lightboxTitle: { flex: 1, color: Palette.surface, fontFamily: Fonts.sansSemiBold, fontSize: 16 },
  closeButton: { ...ledgerControls.secondary, minHeight: 38, paddingHorizontal: 14 },
  closeButtonText: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 14 },
  lightboxImage: { flex: 1, margin: 20 },
  downloadButton: {
    ...ledgerControls.secondary,
    alignSelf: 'center',
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 12,
    paddingHorizontal: 18,
  },
  downloadButtonText: { color: Palette.ink, fontFamily: Fonts.sansBold, fontSize: 14 },
  pressed: { opacity: 0.65 },
});
