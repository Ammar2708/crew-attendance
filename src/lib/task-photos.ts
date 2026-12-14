import { supabase } from '@/lib/supabase';
import { BUSINESS_TIMEZONE } from '@/lib/work-hours';

export type PhotoLocation = {
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  address: string | null;
};

export type PhotoAudit = PhotoLocation & {
  id: string;
  captured_at: string;
  location_status: 'available' | 'unavailable';
  server_timestamp: boolean;
};

export type SavedTaskPhoto = {
  id: string;
  photo_url: string;
  source: 'camera' | 'gallery';
};

const PHOTO_URL_EXPIRY_SECONDS = 60 * 60;
const PHOTO_BATCH_SIZE = 100;

export async function loadTaskPhotoDetails(photos: SavedTaskPhoto[], isOwner: boolean) {
  const urls = new Map<string, string>();
  const audits = new Map<string, PhotoAudit>();

  for (let offset = 0; offset < photos.length; offset += PHOTO_BATCH_SIZE) {
    const batch = photos.slice(offset, offset + PHOTO_BATCH_SIZE);
    const [signed, audit] = await Promise.all([
      supabase.storage.from('task-photos').createSignedUrls(
        [...new Set(batch.map((photo) => photo.photo_url))], PHOTO_URL_EXPIRY_SECONDS,
      ),
      isOwner
        ? supabase.rpc('get_task_photo_audit', { p_photo_ids: batch.map((photo) => photo.id) })
        : null,
    ]);
    if (signed.error) throw signed.error;
    if (audit?.error) throw audit.error;

    for (const photo of signed.data ?? []) {
      if (photo.path && photo.signedUrl) urls.set(photo.path, photo.signedUrl);
    }
    const auditRows = (audit?.data ?? []) as PhotoAudit[];
    for (const photo of auditRows) audits.set(photo.id, photo);
  }

  return { urls, audits };
}

export function formatPhotoCaptureTime(audit: PhotoAudit) {
  const time = new Date(audit.captured_at).toLocaleString('en-GB', {
    timeZone: BUSINESS_TIMEZONE, day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  return audit.server_timestamp ? time : `${time} (legacy timestamp)`;
}

export function formatPhotoAddress(audit: PhotoAudit) {
  return audit.location_status === 'unavailable'
    ? 'Location unavailable'
    : audit.address ?? 'Address unavailable';
}
