import { AudioCaptureError, type AudioSourceMode } from './types';

function getErrorName(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err && typeof err.name === 'string') {
    return err.name;
  }
  return '';
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function normalizeCaptureError(err: unknown, source: AudioSourceMode): AudioCaptureError {
  if (err instanceof AudioCaptureError) {
    return err;
  }

  const name = getErrorName(err);
  const rawMessage = getErrorMessage(err);

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    const message =
      source === 'tab'
        ? 'Screen or tab sharing permission was denied or cancelled. Allow sharing and select "Share tab audio" to record.'
        : 'Microphone permission was denied. Please allow microphone access in your browser settings and try again.';
    return new AudioCaptureError('PERMISSION_DENIED', message, { recoverable: true, cause: err });
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    const message =
      source === 'tab'
        ? 'No shareable tab or audio source was found.'
        : 'No microphone was detected. Connect a microphone and try again.';
    return new AudioCaptureError('DEVICE_NOT_FOUND', message, { recoverable: true, cause: err });
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    const message =
      source === 'tab'
        ? 'Unable to read audio from the selected tab. Make sure the tab is active and try again.'
        : 'Microphone is busy or blocked by another application or OS privacy setting.';
    return new AudioCaptureError('DEVICE_IN_USE', message, { recoverable: true, cause: err });
  }

  if (name === 'NotSupportedError' || name === 'TypeError') {
    return new AudioCaptureError(
      'UNSUPPORTED_BROWSER',
      `Audio capture is not supported in this browser context (${rawMessage}). Use desktop Chrome or Edge over HTTPS or localhost.`,
      { recoverable: false, cause: err }
    );
  }

  return new AudioCaptureError(
    'UNKNOWN',
    rawMessage || 'An unexpected audio capture error occurred.',
    { recoverable: true, cause: err }
  );
}
