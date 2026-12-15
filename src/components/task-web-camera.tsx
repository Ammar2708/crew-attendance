import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';

import { MAX_TASK_VIDEO_SECONDS, TASK_VIDEO_BITRATE, type TaskMediaKind } from '@/lib/task-media';

export type TaskWebCameraHandle = {
  takePhoto: () => Promise<{ uri: string; format: 'jpg' }>;
  record: () => Promise<{ uri: string; contentType: string }>;
  stop: () => void;
};

type Props = {
  ref: Ref<TaskWebCameraHandle>;
  mode: TaskMediaKind;
  photoZoom: number;
  onReady: () => void;
  onError: (message: string) => void;
};

const recordingFormats = [
  'video/mp4;codecs=avc1.42001E,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

function stopRecorder(recorder: MediaRecorder | null) {
  if (recorder && recorder.state !== 'inactive') recorder.stop();
}

export function TaskWebCamera({ ref, mode, photoZoom, onReady, onError }: Props) {
  const previewRef = useRef<HTMLVideoElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const [photoAspect, setPhotoAspect] = useState(4 / 3);

  useEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;
    if (!navigator.mediaDevices?.getUserMedia || (mode === 'video' && typeof MediaRecorder === 'undefined')) {
      onError(mode === 'video' ? 'Video recording is unavailable in this browser.' : 'The camera is unavailable in this browser.');
      return;
    }

    let closed = false;
    let stream: MediaStream | undefined;
    void navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: mode === 'video' ? 1280 : 1920 },
        height: { ideal: mode === 'video' ? 720 : 1080 },
      },
      audio: mode === 'video',
    }).then((source) => {
      if (closed) {
        source.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = source;
      preview.srcObject = source;
    }).catch((error: unknown) => {
      if (closed) return;
      const permission = mode === 'video' ? 'camera and microphone' : 'camera';
      onError(error instanceof DOMException && error.name === 'NotAllowedError'
        ? `Allow ${permission} access in your browser.`
        : `Unable to access the ${permission}.`);
    });

    return () => {
      closed = true;
      stopRecorder(recorderRef.current);
      stream?.getTracks().forEach((track) => track.stop());
      preview.srcObject = null;
    };
  }, [mode, onError]);

  useImperativeHandle(ref, () => ({
    takePhoto() {
      const preview = previewRef.current;
      if (!preview?.videoWidth || !preview.videoHeight) {
        return Promise.reject(new Error('The camera is still starting.'));
      }

      return new Promise((resolve, reject) => {
        const { videoWidth, videoHeight } = preview;
        const cropWidth = videoWidth / photoZoom;
        const cropHeight = videoHeight / photoZoom;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(cropWidth);
        canvas.height = Math.round(cropHeight);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Unable to process this photo.');
        context.drawImage(
          preview,
          (videoWidth - cropWidth) / 2, (videoHeight - cropHeight) / 2, cropWidth, cropHeight,
          0, 0, canvas.width, canvas.height,
        );
        canvas.toBlob((blob) => {
          if (blob?.size) resolve({ uri: URL.createObjectURL(blob), format: 'jpg' });
          else reject(new Error('No photo was captured. Try again.'));
        }, 'image/jpeg', 0.8);
      });
    },
    record() {
      const stream = previewRef.current?.srcObject;
      if (!(stream instanceof MediaStream) || !stream.active) {
        return Promise.reject(new Error('The video camera is still starting.'));
      }

      return new Promise((resolve, reject) => {
        const mimeType = recordingFormats.find((format) => MediaRecorder.isTypeSupported(format));
        if (!mimeType) throw new Error('This browser does not support a compatible video format.');
        const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: TASK_VIDEO_BITRATE });
        const chunks: Blob[] = [];
        let timeout: ReturnType<typeof setTimeout> | undefined;

        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) chunks.push(event.data);
        };
        recorder.onstop = () => {
          clearTimeout(timeout);
          recorderRef.current = null;
          const contentType = (chunks[0]?.type || recorder.mimeType || mimeType).split(';')[0];
          const blob = new Blob(chunks, { type: contentType });
          if (blob.size === 0) {
            reject(new Error('No video was recorded. Try again.'));
            return;
          }
          resolve({ uri: URL.createObjectURL(blob), contentType });
        };
        recorder.onerror = () => {
          clearTimeout(timeout);
          recorderRef.current = null;
          recorder.onstop = null;
          reject(new Error('The video recording was interrupted. Try again.'));
        };
        recorder.start();
        recorderRef.current = recorder;
        timeout = setTimeout(() => stopRecorder(recorder), MAX_TASK_VIDEO_SECONDS * 1_000);
      });
    },
    stop() {
      stopRecorder(recorderRef.current);
    },
  }), [photoZoom]);

  const isPhoto = mode === 'photo';
  return (
    <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', containerType: 'size' }}>
      <div style={isPhoto ? {
        width: '100%', maxWidth: `${100 * photoAspect}cqh`, aspectRatio: photoAspect, overflow: 'hidden',
      } : { width: '100%', height: '100%' }}>
        <video
          ref={previewRef}
          autoPlay
          muted
          playsInline
          onLoadedMetadata={({ currentTarget }) => {
            if (isPhoto && currentTarget.videoHeight) setPhotoAspect(currentTarget.videoWidth / currentTarget.videoHeight);
          }}
          onCanPlay={onReady}
          onError={() => onError('Unable to display the camera preview.')}
          style={{
            display: 'block', width: '100%', height: '100%', objectFit: 'cover', touchAction: 'none',
            transform: isPhoto ? `scale(${photoZoom})` : undefined,
          }}
        />
      </div>
    </div>
  );
}
