export type MicPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface AudioInputDevice {
  deviceId: string;
  label: string;
}

export const ECHO_GUARD_DELAY_MS = 300;
export const MIN_AUDIO_BLOB_BYTES = 120;

const RECORDING_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/wav',
];

export function sanitizeSpeechText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\s*\(Approved FAQ:\s*[^)]+\)\s*/gi, ' ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|\n)\s*[#>*•-]+\s+/g, '$1')
    .replace(/[*_#`>]/g, '')
    .replace(/(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)/gi, '$1 rupees')
    .replace(/\bINR\b/gi, 'rupees')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitSpeechChunks(text: string, maxLen = 160): string[] {
  const clean = sanitizeSpeechText(text);
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const sentences = clean.match(/[^.!?।]+[.!?।]*/g) || [clean];
  const chunks: string[] = [];
  let current = '';

  const pushWrapped = (segment: string) => {
    const words = segment.trim().split(/\s+/);
    let line = '';
    for (const word of words) {
      if (!line) {
        line = word;
      } else if (line.length + 1 + word.length <= maxLen) {
        line += ` ${word}`;
      } else {
        chunks.push(line);
        line = word;
      }
    }
    if (line) chunks.push(line);
  };

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      pushWrapped(sentence);
      continue;
    }
    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxLen) {
      current += ` ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export async function queryMicPermission(): Promise<MicPermissionState> {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
      return 'unknown';
    }
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function enumerateAudioInputs(): Promise<AudioInputDevice[]> {
  try {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    return inputs.map((d, idx) => ({
      deviceId: d.deviceId || `default-${idx}`,
      label: d.label || `Microphone ${idx + 1}`,
    }));
  } catch {
    return [];
  }
}

export function subscribeDeviceChange(onChange: () => void): () => void {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
    return () => {};
  }
  const md = navigator.mediaDevices;
  if (typeof md.addEventListener === 'function') {
    md.addEventListener('devicechange', onChange);
    return () => {
      try {
        md.removeEventListener('devicechange', onChange);
      } catch {
        // ignore
      }
    };
  }
  return () => {};
}

export function pickSupportedRecordingMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/webm';
  }
  for (const mime of RECORDING_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // continue checking
    }
  }
  return '';
}

export function registerPageLifecycleCleanup(onHide: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }
  const handleVisibility = () => {
    if (document.hidden) {
      onHide();
    }
  };
  const handlePageHide = () => {
    onHide();
  };
  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('pagehide', handlePageHide);
  return () => {
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('pagehide', handlePageHide);
  };
}

export interface MicCaptureOptions {
  deviceId?: string;
  enableRecorder?: boolean;
  onLevel?: (rmsLevel: number) => void;
  onTrackEnded?: () => void;
  onTrackMuted?: (muted: boolean) => void;
  signal?: AbortSignal;
}

export interface MicCaptureResult {
  blob: Blob | null;
  tooShort: boolean;
  mimeType: string;
}

export interface MicCaptureSession {
  stop: () => Promise<MicCaptureResult>;
  cancel: () => void;
  getStream: () => MediaStream | null;
  hasRecorder: () => boolean;
}

export async function startMicCaptureSession(options: MicCaptureOptions = {}): Promise<MicCaptureSession> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone capture is not supported in this browser.');
  }

  let cancelled = false;
  let cleanedUp = false;
  let stream: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let rafId: number | null = null;
  let recorder: MediaRecorder | null = null;
  let mimeType = '';
  const chunks: Blob[] = [];
  let stopPromise: Promise<MicCaptureResult> | null = null;

  const stopTracks = (target: MediaStream | null) => {
    if (!target) return;
    for (const track of target.getTracks()) {
      try {
        track.onended = null;
        track.onmute = null;
        track.onunmute = null;
        track.stop();
      } catch {
        // ignore
      }
    }
  };

  const cleanupResources = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    try {
      sourceNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      analyser?.disconnect();
    } catch {
      // ignore
    }
    sourceNode = null;
    analyser = null;
    if (audioContext) {
      try {
        if (audioContext.state !== 'closed') {
          void audioContext.close().catch(() => {});
        }
      } catch {
        // ignore
      }
      audioContext = null;
    }
    stopTracks(stream);
    stream = null;
    options.onLevel?.(0);
  };

  const onAbort = () => {
    cancelled = true;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    cleanupResources();
  };

  if (options.signal) {
    if (options.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    options.signal.addEventListener('abort', onAbort, { once: true });
  }

  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    ...(options.deviceId ? { deviceId: { ideal: options.deviceId } } : {}),
  };

  const acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });

  if (cancelled || options.signal?.aborted) {
    stopTracks(acquiredStream);
    throw new DOMException('Aborted', 'AbortError');
  }

  stream = acquiredStream;

  for (const track of stream.getAudioTracks()) {
    track.onended = () => {
      if (!cleanedUp && !cancelled) {
        cleanupResources();
        options.onTrackEnded?.();
      }
    };
    track.onmute = () => {
      if (!cleanedUp && !cancelled) {
        options.onTrackMuted?.(true);
      }
    };
    track.onunmute = () => {
      if (!cleanedUp && !cancelled) {
        options.onTrackMuted?.(false);
      }
    };
  }

  // Optional live RMS audio level metering via Web Audio API
  if (options.onLevel && typeof window !== 'undefined') {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      try {
        audioContext = new AudioCtx();
        if (audioContext.state === 'suspended') {
          void audioContext.resume().catch(() => {});
        }
        sourceNode = audioContext.createMediaStreamSource(stream);
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        sourceNode.connect(analyser);

        const data = new Uint8Array(analyser.fftSize);
        const tick = () => {
          if (cleanedUp || cancelled || !analyser) return;
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i += 1) {
            const norm = (data[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / data.length);
          const scaled = Math.min(1, rms * 3.5);
          options.onLevel?.(scaled);
          if (typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(tick);
          }
        };
        if (typeof requestAnimationFrame === 'function') {
          rafId = requestAnimationFrame(tick);
        }
      } catch {
        // Metering is optional; continue without crashing
      }
    }
  }

  // Optional MediaRecorder capture for backend STT fallback
  if (options.enableRecorder && typeof MediaRecorder !== 'undefined') {
    try {
      const candidate = pickSupportedRecordingMime();
      recorder = candidate ? new MediaRecorder(stream, { mimeType: candidate }) : new MediaRecorder(stream);
      mimeType = recorder.mimeType || candidate || 'audio/webm';
      recorder.ondataavailable = (evt: BlobEvent) => {
        if (evt.data && evt.data.size > 0) {
          chunks.push(evt.data);
        }
      };
      recorder.start(250);
    } catch {
      recorder = null;
    }
  }

  const finalizeBlob = (): MicCaptureResult => {
    const effectiveMime = mimeType || chunks[0]?.type || 'audio/webm';
    if (!chunks.length) {
      return { blob: null, tooShort: true, mimeType: effectiveMime };
    }
    const blob = new Blob(chunks, { type: effectiveMime });
    if (blob.size < MIN_AUDIO_BLOB_BYTES) {
      return { blob: null, tooShort: true, mimeType: effectiveMime };
    }
    return { blob, tooShort: false, mimeType: effectiveMime };
  };

  return {
    getStream: () => stream,
    hasRecorder: () => recorder !== null,
    cancel: () => {
      cancelled = true;
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.ondataavailable = null;
          recorder.onstop = null;
          recorder.stop();
        } catch {
          // ignore
        }
      }
      cleanupResources();
    },
    stop: () => {
      if (stopPromise) return stopPromise;
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
      if (!recorder || recorder.state === 'inactive') {
        cleanupResources();
        stopPromise = Promise.resolve(finalizeBlob());
        return stopPromise;
      }
      stopPromise = new Promise<MicCaptureResult>((resolve) => {
        const activeRecorder = recorder!;
        let resolved = false;
        const finish = () => {
          if (resolved) return;
          resolved = true;
          cleanupResources();
          resolve(finalizeBlob());
        };
        activeRecorder.onstop = finish;
        activeRecorder.onerror = finish;
        try {
          activeRecorder.stop();
        } catch {
          finish();
        }
        window.setTimeout(finish, 400);
      });
      return stopPromise;
    },
  };
}

export interface SpeechPlaybackOptions {
  lang?: 'auto' | 'hinglish' | 'english' | 'hindi';
  speed?: number;
  muted?: boolean;
  serverAudioBlob?: Blob | null;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (errMessage: string) => void;
}

export interface SpeechPlaybackController {
  speak: (text: string, options?: SpeechPlaybackOptions) => Promise<void>;
  cancel: () => void;
  isSpeaking: () => boolean;
}

export function createSpeechPlaybackController(): SpeechPlaybackController {
  let epoch = 0;
  let speaking = false;
  let activeAudio: HTMLAudioElement | null = null;
  let activeObjectUrl: string | null = null;
  let resumeTimer: number | null = null;

  const clearResumeTimer = () => {
    if (resumeTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(resumeTimer);
      resumeTimer = null;
    }
  };

  const cleanupAudioElement = () => {
    if (activeAudio) {
      try {
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio.pause();
        activeAudio.src = '';
      } catch {
        // ignore
      }
      activeAudio = null;
    }
    if (activeObjectUrl) {
      try {
        URL.revokeObjectURL(activeObjectUrl);
      } catch {
        // ignore
      }
      activeObjectUrl = null;
    }
  };

  const cancel = () => {
    epoch += 1;
    speaking = false;
    clearResumeTimer();
    cleanupAudioElement();
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
  };

  const speakViaSpeechSynthesis = (
    text: string,
    myEpoch: number,
    options: SpeechPlaybackOptions,
  ) => {
    if (
      typeof window === 'undefined' ||
      !('speechSynthesis' in window) ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      if (epoch === myEpoch) {
        speaking = false;
        options.onEnd?.();
      }
      return;
    }

    const chunks = splitSpeechChunks(text, 160);
    if (chunks.length === 0) {
      if (epoch === myEpoch) {
        speaking = false;
        options.onEnd?.();
      }
      return;
    }

    try {
      window.speechSynthesis.cancel();
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    } catch {
      // ignore
    }

    const langCode =
      options.lang === 'english' ? 'en-US' : options.lang === 'hindi' ? 'hi-IN' : 'en-IN';
    const rate = Math.min(2, Math.max(0.5, options.speed ?? 1.0));

    let started = false;
    let index = 0;

    clearResumeTimer();
    resumeTimer = window.setInterval(() => {
      if (epoch !== myEpoch) {
        clearResumeTimer();
        return;
      }
      try {
        if (window.speechSynthesis?.paused) {
          window.speechSynthesis.resume();
        }
      } catch {
        // ignore
      }
    }, 3500);

    const speakNext = () => {
      if (epoch !== myEpoch) {
        clearResumeTimer();
        return;
      }
      if (index >= chunks.length) {
        clearResumeTimer();
        speaking = false;
        options.onEnd?.();
        return;
      }

      const chunk = chunks[index];
      const utterance = new SpeechSynthesisUtterance(chunk);
      const hasDevanagari = /[\u0900-\u097F]/.test(chunk);
      utterance.lang =
        hasDevanagari && options.lang !== 'english' ? 'hi-IN' : langCode;
      utterance.rate = rate;
      utterance.pitch = 1.0;

      utterance.onstart = () => {
        if (epoch !== myEpoch) return;
        speaking = true;
        if (!started) {
          started = true;
          options.onStart?.();
        }
      };

      utterance.onend = () => {
        if (epoch !== myEpoch) return;
        index += 1;
        speakNext();
      };

      utterance.onerror = () => {
        if (epoch !== myEpoch) return;
        clearResumeTimer();
        speaking = false;
        options.onError?.('Browser speech playback failed.');
        options.onEnd?.();
      };

      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        if (epoch !== myEpoch) return;
        clearResumeTimer();
        speaking = false;
        options.onError?.('Browser speech playback failed.');
        options.onEnd?.();
      }
    };

    speakNext();
  };

  const speak = async (text: string, options: SpeechPlaybackOptions = {}): Promise<void> => {
    cancel();
    const myEpoch = epoch;

    if (options.muted) {
      speaking = false;
      options.onEnd?.();
      return;
    }

    const clean = sanitizeSpeechText(text);
    if (!clean) {
      speaking = false;
      options.onEnd?.();
      return;
    }

    if (options.serverAudioBlob && options.serverAudioBlob.size > 0 && typeof Audio !== 'undefined') {
      try {
        const objectUrl = URL.createObjectURL(options.serverAudioBlob);
        const audio = new Audio(objectUrl);
        activeAudio = audio;
        activeObjectUrl = objectUrl;
        audio.playbackRate = Math.min(2, Math.max(0.5, options.speed ?? 1.0));

        await new Promise<void>((resolve, reject) => {
          audio.onended = () => {
            if (epoch !== myEpoch) {
              resolve();
              return;
            }
            cleanupAudioElement();
            speaking = false;
            options.onEnd?.();
            resolve();
          };
          audio.onerror = () => {
            if (epoch !== myEpoch) {
              resolve();
              return;
            }
            cleanupAudioElement();
            reject(new Error('Audio element playback failed'));
          };

          speaking = true;
          options.onStart?.();
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise.catch((err) => {
              cleanupAudioElement();
              reject(err);
            });
          }
        });
        return;
      } catch {
        if (epoch !== myEpoch) return;
        speaking = false;
        cleanupAudioElement();
        // Fall back cleanly to browser speechSynthesis (handles NotAllowedError / decode failure)
      }
    }

    if (epoch !== myEpoch) return;
    speakViaSpeechSynthesis(clean, myEpoch, options);
  };

  return {
    speak,
    cancel,
    isSpeaking: () => speaking,
  };
}
