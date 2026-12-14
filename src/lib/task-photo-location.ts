import * as Location from 'expo-location';
import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';
import type { PhotoLocation } from '@/lib/task-photos';

const POSITION_TIMEOUT_MS = 10_000;
const ADDRESS_TIMEOUT_MS = 5_000;
const UNAVAILABLE: PhotoLocation = {
  latitude: null, longitude: null, accuracy: null, address: null,
};

async function withTimeout<T>(operation: Promise<T>, milliseconds: number): Promise<T | null> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), milliseconds); }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function getPosition() {
  if (Platform.OS === 'web') {
    if (!navigator.geolocation) return null;
    return new Promise<GeolocationCoordinates>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => resolve(coords), reject,
        { enableHighAccuracy: true, maximumAge: 0, timeout: POSITION_TIMEOUT_MS },
      );
    });
  }

  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) return null;
  const position = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.High,
    mayShowUserSettingsDialog: false,
  });
  return position.coords;
}

async function reverseGeocode(latitude: number, longitude: number) {
  if (Platform.OS === 'web') {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return null;
    const response = await fetch('/api/geocode', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ latitude, longitude }),
    });
    if (!response.ok) return null;
    const { address } = await response.json();
    return typeof address === 'string' ? address : null;
  }

  const [place] = await Location.reverseGeocodeAsync({ latitude, longitude });
  if (!place) return null;
  const street = [place.streetNumber, place.street].filter(Boolean).join(' ');
  return place.formattedAddress || [...new Set([
    place.name, street, place.district, place.city, place.region, place.postalCode, place.country,
  ].filter(Boolean))].join(', ');
}

export async function capturePhotoLocation(): Promise<PhotoLocation> {
  const position = await withTimeout(getPosition(), POSITION_TIMEOUT_MS);
  if (!position || !Number.isFinite(position.latitude) || !Number.isFinite(position.longitude)) {
    return UNAVAILABLE;
  }

  const { latitude, longitude, accuracy } = position;
  const address = await withTimeout(reverseGeocode(latitude, longitude), ADDRESS_TIMEOUT_MS);
  return {
    latitude, longitude,
    accuracy: accuracy !== null && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
    address: address?.trim().slice(0, 500) || null,
  };
}
