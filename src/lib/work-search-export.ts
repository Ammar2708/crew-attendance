import { Image as ExpoImage } from 'expo-image';
import { Platform } from 'react-native';

import { createReportDocument, downloadPdf, finishReport } from '@/lib/report-export';
import { formatPhotoAddress, formatPhotoCaptureTime } from '@/lib/task-photos';
import {
  WORK_PAGE_SIZE, formatWorkTime, getWorkPhotos, searchWork,
  type WorkFilters, type WorkPhoto, type WorkTask,
} from '@/lib/work-search';

const MAX_PHOTOS = 12;
const MAX_IMAGE_EDGE = 1200;
const IMAGE_QUALITY = 0.75;
const MARGIN = { top: 20, left: 16, right: 16, bottom: 22 };

export type WorkExportPosition = {
  taskOffset: number;
  photoOffset: number;
  part: number;
};

async function photoBytes(url: string) {
  if (Platform.OS === 'web') {
    const source = document.createElement('img');
    source.crossOrigin = 'anonymous';
    source.src = url;
    await source.decode();
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(source.naturalWidth, source.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Unable to process the photo.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', IMAGE_QUALITY));
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new Error('Unable to process the photo.');
    return new Uint8Array(await blob.arrayBuffer());
  }

  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const { File } = await import('expo-file-system');
  const source = await ExpoImage.loadAsync(url, { maxWidth: MAX_IMAGE_EDGE, maxHeight: MAX_IMAGE_EDGE });
  try {
    const context = ImageManipulator.manipulate(source.isAnimated ? url : source);
    try {
      if (source.isAnimated && source.width > 0 && source.height > 0) {
        const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(source.width, source.height));
        context.resize({
          width: Math.max(1, Math.round(source.width * scale)),
          height: Math.max(1, Math.round(source.height * scale)),
        });
      }
      const image = await context.renderAsync();
      try {
        const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: IMAGE_QUALITY });
        const file = new File(result.uri);
        try {
          return new Uint8Array(await file.arrayBuffer());
        } finally {
          file.delete();
        }
      } finally {
        image.release();
      }
    } finally {
      context.release();
    }
  } finally {
    source.release();
  }
}

function searchSummary(filters: WorkFilters, employeeName: string) {
  const dateRange = filters.start && filters.end ? `${filters.start} to ${filters.end}`
    : filters.start ? `From ${filters.start}` : filters.end ? `Through ${filters.end}` : 'All dates';
  return [
    ['Search', filters.query || 'All work'],
    ...(filters.area ? [['Area / Site', filters.area]] : []),
    ...(filters.project ? [['Project', filters.project]] : []),
    ['Work dates (London)', dateRange],
    ...(filters.employeeId ? [['Employee', employeeName]] : []),
  ];
}

export async function downloadWorkSearchPart({
  filters, employeeName, snapshot, taskCount, photoCount, position,
}: {
  filters: WorkFilters;
  employeeName: string;
  snapshot: string;
  taskCount: number;
  photoCount: number;
  position: WorkExportPosition;
}) {
  const { pdf, autoTable } = await createReportDocument('Work search');
  const tableEnd = () => (pdf as typeof pdf & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  let pageOffset = Math.floor(position.taskOffset / WORK_PAGE_SIZE) * WORK_PAGE_SIZE;
  const page = await searchWork(filters, pageOffset, snapshot);
  if (pageOffset === 0 && (page.task_count !== taskCount || page.photo_count !== photoCount)) {
    throw new Error('The search results changed. Run the search again before downloading.');
  }
  let tasks = page.tasks;
  let { taskOffset, photoOffset } = position;
  let photosWritten = 0;
  let tasksWritten = 0;
  let unavailableImages = 0;

  autoTable(pdf, {
    startY: 38, margin: MARGIN, theme: 'plain',
    body: [
      ...searchSummary(filters, employeeName),
      ['Matching records', `${taskCount} tasks, ${photoCount} attachments`],
      ['PDF', `Part ${position.part}`],
    ],
    styles: { fontSize: 10, cellPadding: 2, overflow: 'linebreak' },
    columnStyles: { 0: { cellWidth: 42, fontStyle: 'bold' } },
  });

  function writeTask(task: WorkTask) {
    autoTable(pdf, {
      startY: tableEnd() + 5, margin: MARGIN, theme: 'grid',
      head: [[photoOffset ? `${task.title} (continued)` : task.title, task.status]],
      body: [
        ['Employee', task.employee_name],
        ['Site address', task.site_address],
        ...(task.area ? [['Area / Site', task.area]] : []),
        ...(task.project_name ? [['Project', task.project_name]] : []),
        ['Assigned', formatWorkTime(task.created_at)],
        ...(task.completed_at ? [['Completed', formatWorkTime(task.completed_at)]] : []),
        ...(task.due_date ? [['Due date', task.due_date]] : []),
        ['Notes', task.notes ?? 'No notes'],
        ['Attachments', String(task.photo_count)],
      ],
      styles: { fontSize: 9, cellPadding: 2.5, overflow: 'linebreak' },
      columnStyles: { 0: { cellWidth: 75 } },
    });
  }

  async function writePhoto(photo: WorkPhoto, number: number) {
    let image: { bytes: Uint8Array; width: number; height: number } | undefined;
    if (photo.kind === 'photo' && photo.url) {
      try {
        const bytes = await photoBytes(photo.url);
        const properties = pdf.getImageProperties(bytes);
        const scale = Math.min(115 / properties.width, 82 / properties.height);
        image = { bytes, width: properties.width * scale, height: properties.height * scale };
      } catch {
        // Retain the entry and its audit information if a stored image is unreadable.
      }
    }
    if (photo.kind === 'photo' && !image) unavailableImages += 1;
    const { audit } = photo;
    const lines = [
      photo.kind === 'video'
        ? `Video ${number} - play in Work Search`
        : `Photo ${number}${image ? '' : ' - image unavailable'}`,
      audit ? formatPhotoCaptureTime(audit) : 'Capture time unavailable',
      audit ? formatPhotoAddress(audit) : 'Location unavailable',
    ];
    const mapsUrl = audit?.latitude != null && audit.longitude != null
      ? `https://www.google.com/maps?q=${audit.latitude},${audit.longitude}` : null;
    autoTable(pdf, {
      startY: tableEnd() + 1, margin: MARGIN, theme: 'grid',
      body: [[lines.join('\n')]],
      styles: {
        fontSize: 9, overflow: 'linebreak',
        cellPadding: { top: image ? image.height + 5 : 3, bottom: mapsUrl ? 10 : 3, left: 3, right: 3 },
      },
      rowPageBreak: 'avoid',
      didDrawCell: ({ cell }) => {
        if (image) pdf.addImage(image.bytes, 'JPEG', cell.x + 3, cell.y + 3, image.width, image.height, photo.id, 'FAST');
        if (mapsUrl) {
          pdf.setFontSize(9);
          pdf.setTextColor(0, 70, 150);
          pdf.textWithLink('Open in Maps', cell.x + 3, cell.y + cell.height - 4, { url: mapsUrl });
        }
      },
    });
  }

  while (taskOffset < taskCount && tasksWritten < WORK_PAGE_SIZE && photosWritten < MAX_PHOTOS) {
    if (taskOffset >= pageOffset + WORK_PAGE_SIZE) {
      pageOffset += WORK_PAGE_SIZE;
      ({ tasks } = await searchWork(filters, pageOffset, snapshot));
    }
    const task = tasks[taskOffset - pageOffset];
    if (!task) throw new Error('The search results changed. Run the search again before downloading.');
    writeTask(task);
    tasksWritten += 1;
    const limit = Math.min(task.photo_count - photoOffset, MAX_PHOTOS - photosWritten);
    if (limit > 0) {
      const photos = await getWorkPhotos(task.id, snapshot, photoOffset, limit);
      if (photos.length !== limit) throw new Error('The attachments changed. Run the search again before downloading.');
      for (const [index, photo] of photos.entries()) {
        await writePhoto(photo, photoOffset + index + 1);
      }
      photosWritten += photos.length;
      photoOffset += photos.length;
    }
    if (photoOffset >= task.photo_count) {
      taskOffset += 1;
      photoOffset = 0;
    }
  }

  const data = finishReport(pdf, 'WORK SEARCH', 'Work dates and capture times are shown in London time.');
  const fileDate = snapshot.slice(0, 10);
  await downloadPdf(data, `work-search-${fileDate}-part-${position.part}.pdf`, 'Save work search PDF');
  const next = taskOffset < taskCount ? { taskOffset, photoOffset, part: position.part + 1 } : null;
  return { next, unavailableImages };
}
