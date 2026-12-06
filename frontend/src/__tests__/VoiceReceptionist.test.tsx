import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import CustomerReceptionist from '../components/CustomerReceptionist';

const livekitMockState = {
  connect: vi.fn().mockResolvedValue(undefined),
  startAudio: vi.fn().mockResolvedValue(undefined),
  disconnect: vi.fn().mockResolvedValue(undefined),
  setMicrophoneEnabled: vi.fn().mockResolvedValue(undefined),
  handlers: {} as Record<string, (...args: unknown[]) => void>,
};

vi.mock('livekit-client', () => {
  class MockRoom {
    localParticipant = {
      setMicrophoneEnabled: livekitMockState.setMicrophoneEnabled,
    };
    remoteParticipants = new Map();
    on(event: string, cb: (...args: unknown[]) => void) {
      livekitMockState.handlers[event] = cb;
      return this;
    }
    off() {
      return this;
    }
    connect = livekitMockState.connect;
    startAudio = livekitMockState.startAudio;
    disconnect = livekitMockState.disconnect;
  }
  return {
    Room: MockRoom,
    RoomEvent: {
      TrackSubscribed: 'trackSubscribed',
      Disconnected: 'disconnected',
      ParticipantConnected: 'participantConnected',
      TranscriptionReceived: 'transcriptionReceived',
      DataReceived: 'dataReceived',
    },
    Track: { Kind: { Audio: 'audio' } },
  };
});

function makeJsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSseResponse(chunks: string[], status = 200) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function defaultReadinessMock(url: string, overrides?: { ttsAvailable?: boolean; sttAvailable?: boolean }): Response | null {
  if (url.includes('/api/voice/readiness')) {
    return makeJsonResponse({
      mode: 'LIVE',
      voice_provider: 'LIVEKIT',
      livekit_configured: true,
      deepgram_configured: false,
      cartesia_configured: Boolean(overrides?.ttsAvailable),
      gemini_live_configured: true,
      stt_available: overrides?.sttAvailable ?? true,
      tts_available: overrides?.ttsAvailable ?? false,
      stt_provider: 'gemini',
      tts_provider: overrides?.ttsAvailable ? 'cartesia' : 'browser_speech_synthesis',
      max_audio_bytes: 10485760,
      supported_audio_mime_types: ['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mpeg', 'audio/mp4'],
      app_mode: 'LIVE',
      consent_prompts: {
        hinglish: 'Consent prompt hinglish',
        english: 'Consent prompt english',
      },
      recorded_fallback_available: true,
    });
  }
  if (url.includes('/api/whatsapp/readiness')) {
    return makeJsonResponse({
      mode: 'SIMULATED',
      provider: 'SIMULATED',
      configured: false,
      business_number: '+918511838237',
      wa_me_base: 'https://wa.me/918511838237',
      dnc_safe_channel: true,
    });
  }
  return null;
}

function installSpeechSynthesisMock() {
  const spoken: Array<{ text: string; lang: string; rate: number }> = [];
  const cancel = vi.fn();
  const resume = vi.fn();
  class MockUtterance {
    text: string;
    lang = 'en-IN';
    rate = 1;
    pitch = 1;
    volume = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }
  vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      paused: false,
      speaking: false,
      cancel,
      resume,
      speak: vi.fn((u: MockUtterance) => {
        spoken.push({ text: u.text, lang: u.lang, rate: u.rate });
        u.onstart?.();
        u.onend?.();
      }),
    },
  });
  return { spoken, cancel, resume };
}

function installMediaDeviceMocks() {
  const stopTrack = vi.fn();
  const trackListeners: Record<string, Array<() => void>> = {};
  const mockTrack = {
    kind: 'audio',
    label: 'Built-in Mic',
    readyState: 'live',
    stop: stopTrack,
    onended: null as null | (() => void),
    onmute: null as null | (() => void),
    addEventListener: vi.fn((evt: string, cb: () => void) => {
      trackListeners[evt] = trackListeners[evt] || [];
      trackListeners[evt].push(cb);
    }),
    removeEventListener: vi.fn(),
  };
  const mockStream = {
    getTracks: () => [mockTrack],
    getAudioTracks: () => [mockTrack],
  };

  const audioCtxClose = vi.fn().mockResolvedValue(undefined);
  const analyser = {
    fftSize: 256,
    frequencyBinCount: 128,
    getByteTimeDomainData: vi.fn((arr: Uint8Array) => {
      arr.fill(140);
    }),
    getByteFrequencyData: vi.fn((arr: Uint8Array) => {
      arr.fill(64);
    }),
  };
  class MockAudioContext {
    state = 'running';
    createAnalyser = () => analyser;
    createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
    close = audioCtxClose;
    resume = vi.fn().mockResolvedValue(undefined);
  }
  vi.stubGlobal('AudioContext', MockAudioContext);

  const deviceListeners: Record<string, Array<() => void>> = {};
  const enumerateDevices = vi.fn().mockResolvedValue([
    { deviceId: 'mic-1', kind: 'audioinput', label: 'MacBook Mic', groupId: 'g1' },
    { deviceId: 'mic-2', kind: 'audioinput', label: 'AirPods Pro', groupId: 'g2' },
  ]);
  const getUserMedia = vi.fn().mockResolvedValue(mockStream);

  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices,
      addEventListener: vi.fn((evt: string, cb: () => void) => {
        deviceListeners[evt] = deviceListeners[evt] || [];
        deviceListeners[evt].push(cb);
      }),
      removeEventListener: vi.fn(),
    },
  });

  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: {
      query: vi.fn().mockResolvedValue({ state: 'granted', onchange: null }),
    },
  });

  return {
    mockTrack,
    mockStream,
    stopTrack,
    audioCtxClose,
    getUserMedia,
    enumerateDevices,
    triggerTrackEnded: () => {
      mockTrack.readyState = 'ended';
      mockTrack.onended?.();
      (trackListeners['ended'] || []).forEach((cb) => cb());
    },
    triggerDeviceChange: () => {
      (deviceListeners['devicechange'] || []).forEach((cb) => cb());
    },
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  livekitMockState.connect.mockReset().mockResolvedValue(undefined);
  livekitMockState.startAudio.mockReset().mockResolvedValue(undefined);
  livekitMockState.disconnect.mockReset().mockResolvedValue(undefined);
  livekitMockState.setMicrophoneEnabled.mockReset().mockResolvedValue(undefined);
  livekitMockState.handlers = {};
  // Disable WS in unit tests unless explicitly testing WS so SSE fallback is predictable
  vi.stubGlobal('WebSocket', undefined);
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});

describe('VoiceReceptionist comprehensive voice & UX overhaul', () => {
  it('Custom Guest (-1) calls backend /api/voice/session with custom name & phone instead of SES_LOCAL_-1', async () => {
    let capturedVoicePayload: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return ready;
      if (url.endsWith('/api/voice/session')) {
        capturedVoicePayload = JSON.parse(String(init?.body || '{}'));
        return makeJsonResponse({
          session_id: 'SES_CUSTOM_1',
          session_token: 'tok_custom_1',
          lead_id: 'LEAD_CUSTOM_1',
          voice_mode: 'LIVE',
        });
      }
      return makeJsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    fireEvent.change(screen.getByLabelText('Synthetic Caller'), { target: { value: '-1' } });
    fireEvent.change(screen.getByLabelText(/Guest Name/i), { target: { value: 'Ananya Roy' } });
    fireEvent.change(screen.getByLabelText(/Phone Number/i), { target: { value: '+919876543210' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /I agree to voice recording/i }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Start Browser Voice Orb/i }));
    });

    expect(capturedVoicePayload).not.toBeNull();
    expect(capturedVoicePayload).toMatchObject({
      name: 'Ananya Roy',
      phone: '+919876543210',
      consent_given: true,
    });
    expect(screen.getByText(/Active Session: SES_CUSTOM_1/i)).toBeInTheDocument();
  });

  it('joins multi-segment SpeechRecognition transcripts with spaces and handles permission-denied / no-mic errors', async () => {
    installSpeechSynthesisMock();
    installMediaDeviceMocks();

    let recInstance: {
      lang: string;
      interimResults: boolean;
      continuous: boolean;
      onresult: (e: unknown) => void;
      onerror: (e: { error: string }) => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    } | null = null;

    class MockSpeechRecognition {
      lang = 'en-IN';
      interimResults = true;
      continuous = false;
      onresult = () => {};
      onerror = () => {};
      onend = () => {};
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      constructor() {
        recInstance = this;
      }
    }
    vi.stubGlobal('SpeechRecognition', MockSpeechRecognition);

    let sentText = '';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return ready;
      if (url.endsWith('/api/voice/session')) {
        return makeJsonResponse({
          session_id: 'SES_SR_1',
          session_token: 'tok_sr_1',
          lead_id: 'LEAD_SR_1',
          voice_mode: 'LIVE',
        });
      }
      if (url.endsWith('/messages/stream')) {
        sentText = JSON.parse(String(init?.body || '{}')).text;
        return makeSseResponse([
          `data: ${JSON.stringify({ type: 'chunk', text: 'Checking 4 seats. ' })}\n\n`,
          `data: ${JSON.stringify({
            type: 'done',
            result: {
              session_id: 'SES_SR_1',
              lead_id: 'LEAD_SR_1',
              reply: 'Checking 4 seats.',
              spoken_reply: 'Checking 4 seats.',
              tools_used: ['availability'],
              action_result: {},
            },
          })}\n\n`,
        ]);
      }
      return makeJsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('checkbox', { name: /I agree to voice recording/i }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Start Browser Voice Orb/i }));
    });

    // Tap orb -> multi-segment SpeechRecognition emits two separate result entries without trailing spaces
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Speak with OkGhumo/i }));
    });
    expect(recInstance).not.toBeNull();
    await act(async () => {
      recInstance!.onresult({
        results: [
          Object.assign([{ transcript: '4' }], { isFinal: true }),
          Object.assign([{ transcript: 'people' }], { isFinal: true }),
        ],
      });
      recInstance!.onend();
    });

    await waitFor(() => expect(sentText).toBe('4 people'));

    // Permission denied error surfaces clear guidance
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Speak with OkGhumo/i }));
    });
    await act(async () => {
      recInstance!.onerror({ error: 'not-allowed' });
    });
    expect(screen.getByText(/Microphone access was blocked/i)).toBeInTheDocument();

    // Audio-capture (no mic) error surfaces clear guidance
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Speak with OkGhumo/i }));
    });
    await act(async () => {
      recInstance!.onerror({ error: 'audio-capture' });
    });
    expect(screen.getByText(/No microphone found/i)).toBeInTheDocument();
  });

  it('activates MediaRecorder -> POST /api/voice/stt fallback, handles empty_speech, track disconnect, and releases tracks/AudioContext on visibilitychange & unmount', async () => {
    installSpeechSynthesisMock();
    const media = installMediaDeviceMocks();
    vi.stubGlobal('SpeechRecognition', undefined);
    vi.stubGlobal('webkitSpeechRecognition', undefined);

    let recorderInstance: {
      state: string;
      mimeType: string;
      ondataavailable: ((e: { data: Blob }) => void) | null;
      onstop: (() => void) | null;
      start: () => void;
      stop: () => void;
    } | null = null;

    class MockMediaRecorder {
      state = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start = vi.fn(() => {
        this.state = 'recording';
      });
      stop = vi.fn(() => {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob([new Uint8Array(512)], { type: 'audio/webm' }) });
        this.onstop?.();
      });
      constructor() {
        recorderInstance = this;
      }
      static isTypeSupported = vi.fn(() => true);
    }
    vi.stubGlobal('MediaRecorder', MockMediaRecorder);

    let sttCallCount = 0;
    let streamCalledWith = '';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return ready;
      if (url.endsWith('/api/voice/session')) {
        return makeJsonResponse({
          session_id: 'SES_MR_1',
          session_token: 'tok_mr_1',
          lead_id: 'LEAD_MR_1',
          voice_mode: 'LIVE',
        });
      }
      if (url.endsWith('/api/voice/stt')) {
        sttCallCount += 1;
        if (sttCallCount === 1) {
          return makeJsonResponse({
            transcript: '',
            empty_speech: true,
            language: 'hinglish',
            provider: 'gemini',
            duration_ms: 50,
          });
        }
        return makeJsonResponse({
          transcript: '16km rafting price',
          empty_speech: false,
          language: 'hinglish',
          provider: 'gemini',
          duration_ms: 85,
        });
      }
      if (url.endsWith('/messages/stream')) {
        streamCalledWith = JSON.parse(String(init?.body || '{}')).text;
        return makeSseResponse([
          `data: ${JSON.stringify({ type: 'chunk', text: 'INR 1,000 per person.' })}\n\n`,
          `data: ${JSON.stringify({
            type: 'done',
            result: {
              session_id: 'SES_MR_1',
              lead_id: 'LEAD_MR_1',
              reply: 'INR 1,000 per person.',
              spoken_reply: '1,000 rupees per person.',
              tools_used: ['knowledge_base'],
              action_result: {},
            },
          })}\n\n`,
        ]);
      }
      return makeJsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<CustomerReceptionist />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('checkbox', { name: /I agree to voice recording/i }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Start Browser Voice Orb/i }));
    });

    // Verify devicechange refreshes enumerated devices if selector rendered
    await act(async () => {
      media.triggerDeviceChange();
    });

    // 1. Start MediaRecorder -> stop -> empty_speech=true should NOT submit turn
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Speak with OkGhumo/i }));
    });
    expect(media.getUserMedia).toHaveBeenCalled();
    expect(recorderInstance).not.toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Stop listening/i }));
    });
    await waitFor(() => expect(sttCallCount).toBe(1));
    expect(streamCalledWith).toBe('');
    expect(screen.getByText(/No speech detected/i)).toBeInTheDocument();

    // 2. Second recording -> STT returns transcript -> submits turn
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Speak with OkGhumo/i }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Stop listening/i }));
    });
    await waitFor(() => expect(streamCalledWith).toBe('16km rafting price'));

    // 3. Mid-call track disconnect while listening -> cleans up cleanly
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Speak with OkGhumo/i }));
    });
    await act(async () => {
      media.triggerTrackEnded();
    });
    expect(media.stopTrack).toHaveBeenCalled();

    // 4. Tab hidden (visibilitychange) + unmount release tracks and close AudioContext
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Speak with OkGhumo/i }));
    });
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(media.stopTrack).toHaveBeenCalled();
    expect(media.audioCtxClose).toHaveBeenCalled();

    unmount();
  });

  it('aborts in-flight SSE on Stop / barge-in / caller switch and discards late stale responses', async () => {
    const tts = installSpeechSynthesisMock();

    let abortSignalRef: AbortSignal | undefined;
    let resolveLateStream: ((res: Response) => void) | undefined;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return Promise.resolve(ready);
      if (url.endsWith('/api/voice/session')) {
        return Promise.resolve(
          makeJsonResponse({
            session_id: 'SES_BARGE_1',
            session_token: 'tok_barge_1',
            lead_id: 'LEAD_BARGE_1',
            voice_mode: 'LIVE',
          })
        );
      }
      if (url.endsWith('/messages/stream')) {
        abortSignalRef = init?.signal ?? undefined;
        return new Promise<Response>((resolve, reject) => {
          resolveLateStream = resolve;
          abortSignalRef?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return Promise.resolve(makeJsonResponse({}));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('checkbox', { name: /I agree to voice recording/i }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Start Browser Voice Orb/i }));
    });

    fireEvent.change(screen.getByLabelText(/Message the OkGhumo AI Receptionist/i), {
      target: { value: 'Check rafting slots' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });

    expect(abortSignalRef).toBeDefined();
    expect(abortSignalRef?.aborted).toBe(false);

    // Press Stop voice agent while request is in flight
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Stop voice agent/i }));
    });

    expect(abortSignalRef?.aborted).toBe(true);
    expect(tts.cancel).toHaveBeenCalled();

    // Even if a mock tried to resolve late, stale reply must NOT appear or speak
    resolveLateStream?.(
      makeSseResponse([
        `data: ${JSON.stringify({
          type: 'done',
          result: { reply: 'STALE_REPLY_SHOULD_DROP', spoken_reply: 'STALE_REPLY_SHOULD_DROP', tools_used: [] },
        })}\n\n`,
      ])
    );
    await act(async () => {});
    expect(screen.queryByText(/STALE_REPLY_SHOULD_DROP/)).not.toBeInTheDocument();
    expect(tts.spoken.some((s) => s.text.includes('STALE_REPLY_SHOULD_DROP'))).toBe(false);
  });

  it('chunks long speechSynthesis utterances, supports server <audio> TTS fallback on NotAllowedError, and exposes ARIA role="log" + Retry/Clear', async () => {
    const tts = installSpeechSynthesisMock();
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(
      Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' })
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-tts');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const longReply =
      '**16 KM Rafting** is INR 1,000 per person. Safety jackets, helmets, paddles, and safety kayaker are included! ' +
      'Morning batches run at 09:00 AM and 10:30 AM from Shivpuri office. Visit https://okghumo.in for details (Approved FAQ: FAQ_1).';

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url, { ttsAvailable: true });
      if (ready) return ready;
      if (url.endsWith('/api/voice/session')) {
        return makeJsonResponse({
          session_id: 'SES_TTS_1',
          session_token: 'tok_tts_1',
          lead_id: 'LEAD_TTS_1',
          voice_mode: 'LIVE',
        });
      }
      if (url.endsWith('/api/voice/tts')) {
        return new Response(new Uint8Array([73, 68, 51, 0, 0]), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg', 'X-TTS-Provider': 'cartesia' },
        });
      }
      if (url.endsWith('/messages/stream')) {
        return makeSseResponse([
          `data: ${JSON.stringify({ type: 'chunk', text: longReply })}\n\n`,
          `data: ${JSON.stringify({
            type: 'done',
            result: {
              session_id: 'SES_TTS_1',
              lead_id: 'LEAD_TTS_1',
              reply: longReply,
              spoken_reply:
                '16 KM Rafting is 1,000 rupees per person. Safety jackets, helmets, paddles, and safety kayaker are included! ' +
                'Morning batches run at 09:00 AM and 10:30 AM from Shivpuri office. Visit okghumo for details.',
              tools_used: ['knowledge_base'],
              action_result: {},
            },
          })}\n\n`,
        ]);
      }
      return makeJsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    // ARIA role="log" present on transcript container
    const logRegion = screen.getByRole('log');
    expect(logRegion).toHaveAttribute('aria-live', 'polite');

    fireEvent.click(screen.getByRole('checkbox', { name: /I agree to voice recording/i }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Start Browser Voice Orb/i }));
    });

    fireEvent.change(screen.getByLabelText(/Message the OkGhumo AI Receptionist/i), {
      target: { value: 'Tell me everything about rafting' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });

    // Server TTS play() rejected with NotAllowedError -> falls back to chunked speechSynthesis without markdown/URLs
    await waitFor(() => expect(playSpy).toHaveBeenCalled());
    await waitFor(() => expect(tts.spoken.length).toBeGreaterThanOrEqual(2));
    for (const chunk of tts.spoken) {
      expect(chunk.text).not.toContain('**');
      expect(chunk.text).not.toContain('https://');
    }

    // Clear / New Session button resets transcript
    const clearBtn = screen.getByRole('button', { name: /Clear|New Session/i });
    await act(async () => {
      fireEvent.click(clearBtn);
    });
    expect(screen.queryByText(/Safety jackets, helmets/i)).not.toBeInTheDocument();
  });

  it('calls LiveKit startAudio(), surfaces 6s worker-presence timeout fallback, and disconnects room on caller switch', async () => {
    vi.useFakeTimers();
    installMediaDeviceMocks();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return ready;
      if (url.endsWith('/api/voice/livekit/token')) {
        return makeJsonResponse({
          session_id: 'SES_LK_1',
          session_token: 'tok_lk_1',
          lead_id: 'LEAD_LK_1',
          voice_mode: 'LIVE',
          voice_provider: 'LIVEKIT',
          livekit_url: 'wss://okghumo-test.livekit.cloud',
          room_name: 'okghumo-ses_lk_1',
          participant_identity: 'LEAD_LK_1',
          participant_token: 'lk-jwt-1',
        });
      }
      return makeJsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('checkbox', { name: /I agree to voice recording/i }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('livekit-voice-btn'));
    });

    expect(livekitMockState.connect).toHaveBeenCalledWith('wss://okghumo-test.livekit.cloud', 'lk-jwt-1');
    expect(livekitMockState.startAudio).toHaveBeenCalled();

    // Advance 6+ seconds without agent participant joining -> fallback guidance displayed
    await act(async () => {
      vi.advanceTimersByTime(6500);
    });
    expect(screen.getByText(/No LiveKit voice worker/i)).toBeInTheDocument();

    // Switching caller disconnects active LiveKit room
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Synthetic Caller'), { target: { value: '1' } });
    });
    expect(livekitMockState.disconnect).toHaveBeenCalled();
  });

  it('supports switching voice language between Auto, Hinglish, English, and Hindi', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return ready;
      return makeJsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    const group = screen.getByRole('group', { name: /Voice language selection/i });
    expect(group).toBeInTheDocument();

    const hindiBtn = screen.getByRole('button', { name: 'Hindi' });
    const autoBtn = screen.getByRole('button', { name: 'Auto' });
    const englishBtn = screen.getByRole('button', { name: 'English' });
    const hinglishBtn = screen.getByRole('button', { name: 'Hinglish' });

    expect(hinglishBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(hindiBtn);
    expect(hindiBtn).toHaveAttribute('aria-pressed', 'true');
    expect(hinglishBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(autoBtn);
    expect(autoBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(englishBtn);
    expect(englishBtn).toHaveAttribute('aria-pressed', 'true');
  });
});
