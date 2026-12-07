import jsQR from 'jsqr';

export type CameraErrorReason = 'denied' | 'missing' | 'unsupported';

export class CameraError extends Error {
  constructor(readonly reason: CameraErrorReason) {
    super(`Camera ${reason}`);
    this.name = 'CameraError';
  }
}

/** How often a frame is read, and the largest side a frame is scaled to before decoding. */
const SCAN_EVERY_MS = 150;
const MAX_SIDE = 640;

function reasonFor(error: unknown): CameraErrorReason {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing';
  return 'unsupported';
}

/**
 * Shows the back camera in `video` and calls `onCode` with the text of every QR it reads
 * (several times a second while the code stays in view). Returns a function that turns the camera off.
 */
export async function startQrCamera(video: HTMLVideoElement, onCode: (text: string) => void): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('unsupported');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  } catch (error) {
    throw new CameraError(reasonFor(error));
  }

  video.srcObject = stream;
  video.muted = true;
  video.setAttribute('playsinline', 'true');
  await video.play().catch(() => undefined);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let stopped = false;
  let timer = 0;

  const tick = () => {
    if (stopped) return;
    if (ctx && video.readyState >= 2 && video.videoWidth) {
      const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
      const width = Math.round(video.videoWidth * scale);
      const height = Math.round(video.videoHeight * scale);
      canvas.width = width;
      canvas.height = height;
      ctx.drawImage(video, 0, 0, width, height);
      const found = jsQR(ctx.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: 'dontInvert' });
      if (found?.data) onCode(found.data);
    }
    timer = window.setTimeout(tick, SCAN_EVERY_MS);
  };
  tick();

  return () => {
    stopped = true;
    window.clearTimeout(timer);
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  };
}
