import type { CameraCapturedPicture } from 'expo-camera';

import type { PhotoLocation } from '@/lib/task-photos';

export const MAX_TASK_VIDEO_SECONDS = 15;
export const MAX_TASK_VIDEO_BYTES = 6 * 1024 * 1024;
export const TASK_VIDEO_BITRATE = 2_500_000;

export type TaskMediaKind = 'photo' | 'video';
export type CapturedTaskMedia = {
  id: string;
  uri: string;
  location: PhotoLocation;
} & (
  | { kind: 'photo'; format?: CameraCapturedPicture['format'] }
  | { kind: 'video'; contentType: string }
);

const imageTypes: Record<string, string> = {
  avif: 'image/avif',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const videoTypes: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

function fileExtension(uri: string) {
  return uri.split(/[?#]/, 1)[0].match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? '';
}

export function taskMediaKind(path: string): TaskMediaKind {
  return Object.hasOwn(videoTypes, fileExtension(path)) ? 'video' : 'photo';
}

export function taskVideoContentType(uri: string) {
  return videoTypes[fileExtension(uri)] ?? videoTypes.mp4;
}

export function taskMediaUploadMetadata(media: CapturedTaskMedia) {
  if (media.kind === 'video') {
    const extension = Object.keys(videoTypes).find((key) => videoTypes[key] === media.contentType);
    if (!extension) throw new Error('This recording format is unavailable. Please try again.');
    return { extension, contentType: media.contentType };
  }

  const uriExtension = fileExtension(media.uri);
  const extension = media.format || (Object.hasOwn(imageTypes, uriExtension) ? uriExtension : 'jpg');
  return { extension, contentType: imageTypes[extension] };
}

export function releaseTaskCapture(uri: string) {
  if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
}
