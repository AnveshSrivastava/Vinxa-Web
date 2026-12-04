export type AudioSourceMode = 'microphone' | 'tab' | 'combined';

export type CaptureStatus =
  | 'idle'
  | 'requesting_permission'
  | 'recording'
  | 'paused'
  | 'stopping'
  | 'stopped'
  | 'error';

export type AudioCaptureErrorCode =
  | 'PERMISSION_DENIED'
  | 'DEVICE_NOT_FOUND'
  | 'DEVICE_IN_USE'
  | 'MISSING_AUDIO_TRACK'
  | 'UNSUPPORTED_BROWSER'
  | 'WORKLET_INIT_FAILED'
  | 'RECORDER_FAILED'
  | 'TRACK_ENDED_UNEXPECTEDLY'
  | 'UNKNOWN';

export class AudioCaptureError extends Error {
  readonly code: AudioCaptureErrorCode;
  readonly recoverable: boolean;

  constructor(
    code: AudioCaptureErrorCode,
    message: string,
    options?: { recoverable?: boolean; cause?: unknown }
  ) {
    super(message, { cause: options?.cause });
    this.name = 'AudioCaptureError';
    this.code = code;
    this.recoverable = options?.recoverable ?? true;
  }
}

export interface RecordedAudioResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  sizeBytes: number;
  source: AudioSourceMode;
  stoppedReason: 'user' | 'track_ended';
}

export interface AudioCaptureCallbacks {
  /** Called with 16kHz 16-bit signed little-endian mono PCM chunks (~100ms / 3200 bytes). */
  onPcmChunk?: (chunk: ArrayBuffer, elapsedMs: number) => void;
  /** Called continuously with normalized RMS signal level [0..1]. */
  onLevel?: (rms: number) => void;
  /** Called on capture lifecycle transitions. */
  onStatusChange?: (status: CaptureStatus) => void;
  /** Called when an unexpected track end or recorder/worklet failure occurs. */
  onError?: (error: AudioCaptureError) => void;
  /** Called when capture stops (including unexpected external track termination). */
  onStopped?: (result: RecordedAudioResult) => void;
}
