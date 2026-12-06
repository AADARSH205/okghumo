import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldAlert,
  Clock,
  Sparkles,
  ArrowUpRight,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api, API_BASE, ApiError, type MessageTurnResponse } from '../api';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildHoldShareMessage, buildWhatsAppUrl } from '../utils/whatsapp';
import { evaluateOfflineConcierge } from '../utils/offlineConcierge';
import {
  createSpeechPlaybackController,
  ECHO_GUARD_DELAY_MS,
  enumerateAudioInputs,
  queryMicPermission,
  registerPageLifecycleCleanup,
  startMicCaptureSession,
  subscribeDeviceChange,
  type AudioInputDevice,
  type MicCaptureSession,
} from '../utils/voiceAudio';

export interface HoldUpdatePayload {
  slotId: string;
  seatsDelta: number;
}

export interface CustomerReceptionistProps {
  prefillPrompt?: { text: string; nonce: number; channel?: 'chat' | 'whatsapp' } | null;
  onHoldUpdate?: (update: HoldUpdatePayload) => void;
  businessNumber?: string | null;
}

interface ChatMessage {
  id: string;
  role: 'customer' | 'assistant' | 'system';
  text: string;
  tools?: string[];
  isHold?: boolean;
}

type BrowserRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
  abort?: () => void;
};

const SYNTHETIC_CALLERS = [
  { label: 'Rohit Verma (6→9 Hold Resize)', phone: '+919800000103', name: 'Rohit Verma', prompt: '4 logon ke liye Saturday 10:30 AM rafting hold kar do' },
  { label: 'Priya Nair (Returning Status)', phone: '+919800000102', name: 'Priya Nair', prompt: 'Hi, what is my booking status?' },
  { label: 'Kabir Das (38kg Safety Gate)', phone: '+919800000105', name: 'Kabir Das', prompt: 'Mera weight 38 kg hai, kya main 83m bungee kar sakta hoon?' },
  { label: 'Meera Joshi (Human Escalation)', phone: '+919800000104', name: 'Meera Joshi', prompt: 'Hi, I want rafting for 2 people, I am pregnant.' },
  { label: 'Sneha Patel (After-Hours FAQ)', phone: '+919800000108', name: 'Sneha Patel', prompt: 'River rafting ka price kya hai aur kya swimming zaroori hai?' },
  { label: 'New Guest (Human Handover)', phone: '+919800000999', name: 'Demo Guest', prompt: 'Please connect me with your human team for a 12-person corporate trip.' },
];

const QUICK_PROMPTS = [
  'River rafting ka price aur timing kya hai?',
  '4 logon ke liye Saturday 10:30 AM rafting hold kar do',
  'My weight is 38 kg, can I do 83m bungee?',
  'Please connect me with human staff for a 12-person corporate trip',
];

const METER_BASE_BARS = [10, 16, 12, 18, 9, 14];

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export default function CustomerReceptionist({
  prefillPrompt = null,
  onHoldUpdate,
  businessNumber = null,
}: CustomerReceptionistProps) {
  const [selectedCallerIdx, setSelectedCallerIdx] = useState(0);
  const [customName, setCustomName] = useState('');
  const [customPhone, setCustomPhone] = useState('');

  const getActiveCaller = (idx = selectedCallerIdx) => {
    if (idx === -1) {
      return {
        label: 'Custom Guest',
        name: customName.trim() || 'Explorer Guest',
        phone: customPhone.trim() || '+919800009999',
        prompt: '',
      };
    }
    return SYNTHETIC_CALLERS[idx] || SYNTHETIC_CALLERS[0];
  };

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedText, setLastFailedText] = useState<string | null>(null);

  const [voiceMode, setVoiceMode] = useState('SIMULATED');
  const [waMode, setWaMode] = useState('SIMULATED');
  const [waNumber, setWaNumber] = useState<string | null>(businessNumber);
  const [consentLang, setConsentLang] = useState<'auto' | 'hinglish' | 'english' | 'hindi'>('hinglish');
  const [detectedLangLabel, setDetectedLangLabel] = useState<string>('');
  const [consentGiven, setConsentGiven] = useState(false);
  const [consentPrompts, setConsentPrompts] = useState<Record<string, string>>({});
  const consentPrompt = consentPrompts[consentLang] || consentPrompts.hinglish || '';
  const [activeHold, setActiveHold] = useState<Record<string, unknown> | null>(null);
  const [whatsappView, setWhatsappView] = useState(false);

  const [isVoiceActive, setIsVoiceActive] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [micRecordingMode, setMicRecordingMode] = useState(false);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [voiceHint, setVoiceHint] = useState('Start a voice session, then tap the orb to speak.');
  const [ttsAvailable, setTtsAvailable] = useState(false);
  const [audioDevices, setAudioDevices] = useState<AudioInputDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [handsFree, setHandsFree] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speechSpeed, setSpeechSpeed] = useState(1.0);
  const [muted, setMuted] = useState(false);

  const [livekitRoom, setLivekitRoom] = useState<{
    room_name: string;
    livekit_url: string;
    mode: string;
    error?: string | null;
  } | null>(null);
  const [livekitConnecting, setLivekitConnecting] = useState(false);
  const [livekitConnected, setLivekitConnected] = useState(false);
  const [livekitAgentWaiting, setLivekitAgentWaiting] = useState(false);
  const [livekitMuted, setLivekitMuted] = useState(false);
  const [livekitReconnecting, setLivekitReconnecting] = useState(false);

  // Keyed globally by hold_id across sessions so re-querying an existing ACTIVE hold never double-counts seats.
  const trackedHoldsRef = useRef<Record<string, number>>({});
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const micCaptureRef = useRef<MicCaptureSession | null>(null);
  const micGetUserMediaAbortRef = useRef<AbortController | null>(null);
  const speechControllerRef = useRef(createSpeechPlaybackController());
  const ttsFetchAbortRef = useRef<AbortController | null>(null);
  const echoGuardTimerRef = useRef<number | null>(null);

  const livekitRoomRef = useRef<{
    disconnect: () => Promise<void> | void;
    localParticipant?: { setMicrophoneEnabled: (enabled: boolean) => Promise<unknown> };
  } | null>(null);
  const livekitAudioRef = useRef<HTMLAudioElement | null>(null);
  const livekitAgentTimerRef = useRef<number | null>(null);

  const inFlightRef = useRef(false);
  const turnEpochRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeTurnIdRef = useRef<string | null>(null);
  const lastSubmitRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  // Voice WebSocket state (lazy, non-blocking, active voice mode only)
  const voiceWsRef = useRef<WebSocket | null>(null);
  const voiceWsReadyRef = useRef(false);
  const voiceWsTurnRef = useRef<{
    turnId: string;
    resolve: (res: MessageTurnResponse) => void;
    reject: (err: unknown) => void;
    onChunk: (partial: string) => void;
    assembled: string;
  } | null>(null);

  // Refs synced with latest state for async callbacks
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;
  const isVoiceActiveRef = useRef(isVoiceActive);
  isVoiceActiveRef.current = isVoiceActive;
  const livekitConnectedRef = useRef(livekitConnected);
  livekitConnectedRef.current = livekitConnected;
  const voiceListeningRef = useRef(voiceListening);
  voiceListeningRef.current = voiceListening;
  const autoSpeakRef = useRef(autoSpeak);
  autoSpeakRef.current = autoSpeak;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const speechSpeedRef = useRef(speechSpeed);
  speechSpeedRef.current = speechSpeed;
  const consentLangRef = useRef(consentLang);
  consentLangRef.current = consentLang;

  const clearEchoGuardTimer = useCallback(() => {
    if (echoGuardTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(echoGuardTimerRef.current);
      echoGuardTimerRef.current = null;
    }
  }, []);

  const clearLivekitTimer = useCallback(() => {
    if (livekitAgentTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(livekitAgentTimerRef.current);
      livekitAgentTimerRef.current = null;
    }
  }, []);

  const disconnectLivekit = useCallback(async () => {
    clearLivekitTimer();
    setLivekitAgentWaiting(false);
    setLivekitConnected(false);
    const room = livekitRoomRef.current;
    livekitRoomRef.current = null;
    if (room) {
      try {
        await room.disconnect();
      } catch {
        // ignore cleanup error
      }
    }
  }, [clearLivekitTimer]);

  const stopVoiceReply = useCallback(() => {
    clearEchoGuardTimer();
    if (ttsFetchAbortRef.current) {
      ttsFetchAbortRef.current.abort();
      ttsFetchAbortRef.current = null;
    }
    speechControllerRef.current.cancel();
    setVoiceSpeaking(false);
  }, [clearEchoGuardTimer]);

  const stopMicAndRecognition = useCallback(() => {
    clearEchoGuardTimer();
    if (micGetUserMediaAbortRef.current) {
      micGetUserMediaAbortRef.current.abort();
      micGetUserMediaAbortRef.current = null;
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        rec.onresult = () => {};
        rec.onerror = () => {};
        rec.onend = () => {};
        if (typeof rec.abort === 'function') {
          rec.abort();
        } else {
          rec.stop();
        }
      } catch {
        // ignore
      }
    }
    if (micCaptureRef.current) {
      micCaptureRef.current.cancel();
      micCaptureRef.current = null;
    }
    setMicRecordingMode(false);
    setVoiceListening(false);
    setVoiceLevel(0);
  }, [clearEchoGuardTimer]);

  const closeVoiceWs = useCallback(() => {
    voiceWsReadyRef.current = false;
    if (voiceWsTurnRef.current) {
      voiceWsTurnRef.current.reject(new DOMException('Aborted', 'AbortError'));
      voiceWsTurnRef.current = null;
    }
    const ws = voiceWsRef.current;
    voiceWsRef.current = null;
    if (ws) {
      try {
        ws.onopen = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.onmessage = null;
        ws.close();
      } catch {
        // ignore
      }
    }
  }, []);

  const interruptActiveTurn = useCallback(() => {
    turnEpochRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (voiceWsRef.current && voiceWsRef.current.readyState === WebSocket.OPEN && activeTurnIdRef.current) {
      try {
        voiceWsRef.current.send(
          JSON.stringify({ type: 'interrupt', turn_id: activeTurnIdRef.current }),
        );
      } catch {
        // ignore
      }
    }
    if (voiceWsTurnRef.current) {
      voiceWsTurnRef.current.reject(new DOMException('Aborted', 'AbortError'));
      voiceWsTurnRef.current = null;
    }
    activeTurnIdRef.current = null;
    inFlightRef.current = false;
    setLoading(false);
    stopVoiceReply();
  }, [stopVoiceReply]);

  // Refresh audio input device list & watch devicechange
  useEffect(() => {
    let active = true;
    const refreshDevices = () => {
      void enumerateAudioInputs().then((list) => {
        if (!active) return;
        setAudioDevices(list);
        setSelectedDeviceId((prev) => {
          if (prev && list.some((d) => d.deviceId === prev)) return prev;
          return list[0]?.deviceId || '';
        });
      });
    };
    refreshDevices();
    const unsubscribe = subscribeDeviceChange(refreshDevices);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Readiness fetch
  useEffect(() => {
    api.voiceReadiness()
      .then((r) => {
        setVoiceMode(r.mode);
        setTtsAvailable(Boolean(r.tts_available));
        setConsentPrompts(r.consent_prompts || {});
      })
      .catch(() => {});
    api.whatsappReadiness()
      .then((r) => {
        setWaMode(r.mode);
        if (r.business_number) setWaNumber(r.business_number);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (prefillPrompt?.text) {
      setInput(prefillPrompt.text);
      if (prefillPrompt.channel === 'whatsapp') {
        setWhatsappView(true);
      }
    }
  }, [prefillPrompt?.nonce, prefillPrompt?.text, prefillPrompt?.channel]);

  // Auto-scroll transcript container
  useEffect(() => {
    if (typeof transcriptEndRef.current?.scrollIntoView === 'function') {
      transcriptEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages, loading]);

  // Lazy non-blocking WS /api/ws/voice/{session_id} ONLY in active voice mode
  useEffect(() => {
    if (
      !isVoiceActive ||
      !sessionId ||
      !sessionToken ||
      sessionToken === 'local_concierge' ||
      typeof WebSocket === 'undefined'
    ) {
      closeVoiceWs();
      return;
    }

    const wsBase = API_BASE
      ? API_BASE.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;

    let socket: WebSocket | null = null;
    try {
      socket = new WebSocket(
        `${wsBase}/api/ws/voice/${encodeURIComponent(sessionId)}?token=${encodeURIComponent(sessionToken)}`,
      );
      voiceWsRef.current = socket;

      socket.onopen = () => {
        if (voiceWsRef.current === socket) {
          voiceWsReadyRef.current = true;
        }
      };

      socket.onclose = () => {
        if (voiceWsRef.current === socket) {
          voiceWsReadyRef.current = false;
          if (voiceWsTurnRef.current) {
            voiceWsTurnRef.current.reject(new Error('Voice WebSocket closed'));
            voiceWsTurnRef.current = null;
          }
        }
      };

      socket.onerror = () => {
        // Silent fallback to SSE — never surface role="alert" on WS failure
        if (voiceWsRef.current === socket) {
          voiceWsReadyRef.current = false;
          if (voiceWsTurnRef.current) {
            voiceWsTurnRef.current.reject(new Error('Voice WebSocket unavailable'));
            voiceWsTurnRef.current = null;
          }
        }
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data || '{}')) as {
            type?: string;
            turn_id?: string;
            text?: string;
            status?: number;
            detail?: string;
            result?: MessageTurnResponse;
          };
          const pending = voiceWsTurnRef.current;
          if (!pending || (data.turn_id && data.turn_id !== pending.turnId)) return;

          if (data.type === 'text_chunk' && data.text) {
            pending.assembled += data.text;
            pending.onChunk(pending.assembled);
          } else if (data.type === 'turn_cancelled') {
            voiceWsTurnRef.current = null;
            pending.reject(new DOMException('Aborted', 'AbortError'));
          } else if (data.type === 'error') {
            voiceWsTurnRef.current = null;
            pending.reject(new ApiError(data.detail || 'Voice turn failed', data.status ?? 500));
          } else if (data.type === 'turn_done' && data.result) {
            voiceWsTurnRef.current = null;
            pending.resolve(data.result);
          }
        } catch {
          // ignore malformed frames
        }
      };
    } catch {
      voiceWsReadyRef.current = false;
    }

    return () => {
      closeVoiceWs();
    };
  }, [isVoiceActive, sessionId, sessionToken, closeVoiceWs]);

  // Lifecycle cleanup on tab hide / pagehide / unmount
  useEffect(() => {
    const releaseAll = () => {
      interruptActiveTurn();
      stopMicAndRecognition();
      closeVoiceWs();
      void disconnectLivekit();
    };
    const unregister = registerPageLifecycleCleanup(releaseAll);
    return () => {
      unregister();
      releaseAll();
    };
  }, [interruptActiveTurn, stopMicAndRecognition, closeVoiceWs, disconnectLivekit]);

  const startListeningRef = useRef<() => void>(() => {});

  const speakVoiceReply = useCallback(
    async (text: string, spokenText?: string, turnEpochSnapshot = turnEpochRef.current) => {
      if (!text || !autoSpeakRef.current || mutedRef.current) return;
      if (turnEpochRef.current !== turnEpochSnapshot) return;
      if (voiceListeningRef.current) return;

      stopVoiceReply();

      const targetSpeech = (spokenText || text).trim();
      if (!targetSpeech) return;

      let serverAudioBlob: Blob | null = null;
      if (ttsAvailable) {
        const ttsAbort = new AbortController();
        ttsFetchAbortRef.current = ttsAbort;
        try {
          const ttsRes = await api.synthesizeVoiceTts(
            targetSpeech,
            consentLangRef.current,
            speechSpeedRef.current,
            ttsAbort.signal,
          );
          if (turnEpochRef.current !== turnEpochSnapshot || voiceListeningRef.current || mutedRef.current) {
            return;
          }
          serverAudioBlob = ttsRes.audioBlob;
        } catch (err) {
          if (isAbortError(err) || turnEpochRef.current !== turnEpochSnapshot) {
            return;
          }
          // Fall back cleanly to browser speechSynthesis
        } finally {
          if (ttsFetchAbortRef.current === ttsAbort) {
            ttsFetchAbortRef.current = null;
          }
        }
      }

      if (turnEpochRef.current !== turnEpochSnapshot || voiceListeningRef.current || mutedRef.current) {
        return;
      }

      await speechControllerRef.current.speak(targetSpeech, {
        lang: consentLangRef.current,
        speed: speechSpeedRef.current,
        muted: mutedRef.current,
        serverAudioBlob,
        onStart: () => {
          if (turnEpochRef.current !== turnEpochSnapshot) return;
          setVoiceSpeaking(true);
          setVoiceHint('OkGhumo is replying…');
        },
        onEnd: () => {
          setVoiceSpeaking(false);
          if (turnEpochRef.current !== turnEpochSnapshot) return;
          if (
            handsFreeRef.current &&
            isVoiceActiveRef.current &&
            !livekitConnectedRef.current &&
            !voiceListeningRef.current
          ) {
            setVoiceHint('Hands-free listening resuming…');
            clearEchoGuardTimer();
            echoGuardTimerRef.current = window.setTimeout(() => {
              echoGuardTimerRef.current = null;
              if (
                handsFreeRef.current &&
                isVoiceActiveRef.current &&
                !livekitConnectedRef.current &&
                !voiceListeningRef.current &&
                !inFlightRef.current
              ) {
                startListeningRef.current();
              }
            }, ECHO_GUARD_DELAY_MS);
          } else {
            setVoiceHint('Tap the orb when you are ready to speak again.');
          }
        },
        onError: () => {
          setVoiceSpeaking(false);
        },
      });
    },
    [stopVoiceReply, ttsAvailable, clearEchoGuardTimer],
  );

  const startSession = async (callerIdx: number, mode: 'chat' | 'voice' | 'whatsapp' = 'chat') => {
    interruptActiveTurn();
    stopMicAndRecognition();
    if (mode !== 'voice') {
      void disconnectLivekit();
      setLivekitRoom(null);
    }

    setError(null);
    setLastFailedText(null);
    setLoading(true);
    setActiveHold(null);
    lastSubmitRef.current = { text: '', at: 0 };

    const caller = getActiveCaller(callerIdx);
    try {
      if (mode === 'voice') {
        const res = await api.startVoiceSession({
          phone: caller.phone,
          name: caller.name,
          consent_given: consentGiven,
          consent_lang: consentLang,
        });
        setSessionId(res.session_id);
        setSessionToken(res.session_token);
        setIsVoiceActive(true);
        setWhatsappView(false);
        setMessages([
          {
            id: 'sys_1',
            role: 'system',
            text: `Voice session (${res.voice_mode}) started for ${caller.name}. Consent recorded (${consentLang}).`,
          },
        ]);
      } else if (mode === 'whatsapp') {
        const res = await api.createConversation({
          phone: caller.phone,
          name: caller.name,
          channel: 'whatsapp',
        });
        setSessionId(res.session_id);
        setSessionToken(res.session_token);
        setIsVoiceActive(false);
        setWhatsappView(true);
        setMessages([
          {
            id: 'sys_1',
            role: 'system',
            text: `WhatsApp Business channel (${waMode}) connected for ${caller.name} (${caller.phone}).`,
          },
        ]);
      } else {
        const res = await api.createConversation({
          phone: caller.phone,
          name: caller.name,
          channel: 'chat',
        });
        setSessionId(res.session_id);
        setSessionToken(res.session_token);
        setIsVoiceActive(false);
        setWhatsappView(false);
        setMessages([
          {
            id: 'sys_1',
            role: 'system',
            text: `Private customer session started for ${caller.name} (${res.session_id}).`,
          },
        ]);
      }
      setInput(caller.prompt);
    } catch {
      const fallbackId = `SES_LOCAL_${callerIdx}`;
      setSessionId(fallbackId);
      setSessionToken('local_concierge');
      setIsVoiceActive(mode === 'voice');
      setWhatsappView(mode === 'whatsapp');
      setMessages([
        {
          id: 'sys_1',
          role: 'system',
          text: `${mode === 'whatsapp' ? 'WhatsApp AI' : mode === 'voice' ? 'Voice' : 'Concierge'} session ready for ${caller.name} (252 experiences loaded).`,
        },
      ]);
      setInput(caller.prompt);
    } finally {
      setLoading(false);
    }
  };

  const resetSession = useCallback(() => {
    interruptActiveTurn();
    stopMicAndRecognition();
    closeVoiceWs();
    void disconnectLivekit();
    setSessionId(null);
    setSessionToken(null);
    setActiveHold(null);
    setError(null);
    setLastFailedText(null);
    setMessages([]);
    setIsVoiceActive(false);
    setLivekitRoom(null);
    setVoiceTranscript('');
    setVoiceHint('Start a voice session, then tap the orb to speak.');
    lastSubmitRef.current = { text: '', at: 0 };
  }, [interruptActiveTurn, stopMicAndRecognition, closeVoiceWs, disconnectLivekit]);

  const handleSend = useCallback(
    async (customText?: string, fromVoice = false) => {
      const text = (customText ?? input).trim();
      const now = Date.now();
      if (!text) return;

      // Preserve duplicate-submit protection while allowing barge-in for genuinely different utterances
      if (lastSubmitRef.current.text === text && (inFlightRef.current || now - lastSubmitRef.current.at < 1500)) {
        return;
      }
      if (inFlightRef.current || loading) {
        interruptActiveTurn();
      } else {
        stopVoiceReply();
      }

      const myEpoch = ++turnEpochRef.current;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      inFlightRef.current = true;
      lastSubmitRef.current = { text, at: now };

      const requestKey = `req_${now}_${Math.random().toString(36).slice(2, 8)}`;
      const turnId = `t_${myEpoch}_${now}`;
      activeTurnIdRef.current = turnId;
      const assistantMsgId = `a_${now}_${myEpoch}`;
      let streamBubbleAdded = false;

      setError(null);
      setLastFailedText(null);
      setLoading(true);
      setMessages((prev) => [...prev, { id: `c_${now}_${myEpoch}`, role: 'customer', text }]);
      if (!customText) setInput('');

      try {
        const caller = getActiveCaller();
        let res: MessageTurnResponse;

        if (whatsappView) {
          const waRes = await api.whatsappInbound(
            {
              from_phone: caller.phone,
              profile_name: caller.name,
              text,
              message_id: requestKey,
            },
            controller.signal,
          );
          if (turnEpochRef.current !== myEpoch || controller.signal.aborted) return;
          setSessionId(waRes.session_id);
          res = waRes;
          setMessages((prev) => [
            ...prev,
            {
              id: assistantMsgId,
              role: 'assistant',
              text: res.reply,
              tools: res.tools_used,
              isHold: Boolean((res.action_result as { hold?: Record<string, unknown> })?.hold?.hold_created),
            },
          ]);
        } else {
          let sid = sessionId;
          let tok = sessionToken;
          if (!sid || !tok || tok === 'local_concierge') {
            const created = await api.createConversation({
              phone: caller.phone,
              name: caller.name,
              channel: isVoiceActive ? 'voice' : 'chat',
            });
            if (turnEpochRef.current !== myEpoch || controller.signal.aborted) return;
            sid = created.session_id;
            tok = created.session_token;
            setSessionId(sid);
            setSessionToken(tok);
          }

          const handleChunk = (partialReply: string) => {
            if (turnEpochRef.current !== myEpoch || controller.signal.aborted) return;
            const wasAdded = streamBubbleAdded;
            streamBubbleAdded = true;
            setMessages((prev) => {
              if (!wasAdded && !prev.some((m) => m.id === assistantMsgId)) {
                return [...prev, { id: assistantMsgId, role: 'assistant', text: partialReply }];
              }
              return prev.map((m) => (m.id === assistantMsgId ? { ...m, text: partialReply } : m));
            });
          };

          let wsResult: MessageTurnResponse | null = null;
          if (
            isVoiceActive &&
            voiceWsReadyRef.current &&
            voiceWsRef.current &&
            voiceWsRef.current.readyState === WebSocket.OPEN
          ) {
            try {
              wsResult = await new Promise<MessageTurnResponse>((resolve, reject) => {
                const ws = voiceWsRef.current;
                if (!ws || ws.readyState !== WebSocket.OPEN) {
                  reject(new Error('WS not open'));
                  return;
                }
                const onAbort = () => {
                  if (voiceWsTurnRef.current?.turnId === turnId) {
                    voiceWsTurnRef.current = null;
                  }
                  reject(new DOMException('Aborted', 'AbortError'));
                };
                controller.signal.addEventListener('abort', onAbort, { once: true });
                voiceWsTurnRef.current = {
                  turnId,
                  resolve: (r) => {
                    controller.signal.removeEventListener('abort', onAbort);
                    resolve(r);
                  },
                  reject: (e) => {
                    controller.signal.removeEventListener('abort', onAbort);
                    reject(e);
                  },
                  onChunk: handleChunk,
                  assembled: '',
                };
                ws.send(
                  JSON.stringify({
                    type: 'user_utterance',
                    turn_id: turnId,
                    text,
                    lang: consentLangRef.current,
                    request_key: requestKey,
                  }),
                );
              });
            } catch (wsErr) {
              if (isAbortError(wsErr) || controller.signal.aborted || turnEpochRef.current !== myEpoch) {
                throw wsErr;
              }
              if (wsErr instanceof ApiError) {
                throw wsErr;
              }
              // Otherwise fall through transparently to SSE streamMessage
            }
          }

          if (wsResult) {
            res = wsResult;
          } else if (typeof api.streamMessage === 'function') {
            res = await api.streamMessage(sid, tok, text, handleChunk, requestKey, controller.signal);
          } else {
            res = await api.sendMessage(sid, tok, text, requestKey, controller.signal);
          }

          if (turnEpochRef.current !== myEpoch || controller.signal.aborted) return;

          const holdInfo = (res.action_result as { hold?: Record<string, unknown> })?.hold;
          const holdUpdated = Boolean(holdInfo && (holdInfo.hold_created || holdInfo.modified));
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === assistantMsgId);
            if (!exists) {
              return [
                ...prev,
                {
                  id: assistantMsgId,
                  role: 'assistant',
                  text: res.reply,
                  tools: res.tools_used,
                  isHold: holdUpdated,
                },
              ];
            }
            return prev.map((m) =>
              m.id === assistantMsgId
                ? { ...m, text: res.reply, tools: res.tools_used, isHold: holdUpdated }
                : m,
            );
          });
        }

        if (turnEpochRef.current !== myEpoch || controller.signal.aborted) return;

        const holdInfo = (res.action_result as { hold?: Record<string, unknown> })?.hold;
        const holdUpdated = Boolean(holdInfo && (holdInfo.hold_created || holdInfo.modified));

        if (holdInfo && holdUpdated) {
          const holdId = String(holdInfo.hold_id || '');
          const slotId = String(holdInfo.slot_id || '');
          const newSeats = Number(holdInfo.seats ?? 0);
          const prevSeats =
            trackedHoldsRef.current[holdId] ??
            (holdInfo.modified && typeof holdInfo.previous_seats === 'number'
              ? holdInfo.previous_seats
              : 0);
          const seatsDelta = newSeats - prevSeats;
          if (holdId) {
            trackedHoldsRef.current[holdId] = newSeats;
          }
          setActiveHold(holdInfo);
          if (slotId && seatsDelta !== 0) {
            onHoldUpdate?.({ slotId, seatsDelta });
          }
        }

        if ((fromVoice || isVoiceActive) && !voiceListeningRef.current) {
          void speakVoiceReply(res.reply, res.spoken_reply, myEpoch);
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted || turnEpochRef.current !== myEpoch) {
          if (streamBubbleAdded) {
            setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
          }
          return;
        }

        const status = err instanceof ApiError ? err.status : undefined;
        const errMsg = err instanceof Error ? err.message : '';

        if (status === 429 || errMsg.includes('Too many messages')) {
          if (streamBubbleAdded) {
            setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
          }
          setLastFailedText(text);
          setError(errMsg || 'Too many messages in a short time. Please wait a few seconds.');
          return;
        }

        if (status === 401 || status === 403 || status === 404) {
          if (streamBubbleAdded) {
            setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
          }
          setSessionId(null);
          setSessionToken(null);
          lastSubmitRef.current = { text: '', at: 0 };
          setLastFailedText(text);
          setError('Your session expired or could not be found. Session reset — please send your message again.');
          return;
        }

        setLastFailedText(text);
        setError(
          'Live backend desk is temporarily unavailable — showing verified offline catalog info. Live slot holds and booking capture require server connection.',
        );
        const localRes = evaluateOfflineConcierge(text, messages);
        if (localRes.holdInfo) {
          setActiveHold(localRes.holdInfo);
          onHoldUpdate?.({
            slotId: localRes.holdInfo.slot_id,
            seatsDelta: localRes.holdInfo.seats,
          });
        }
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === assistantMsgId);
          const nextBubble: ChatMessage = {
            id: assistantMsgId,
            role: 'assistant',
            text: localRes.reply,
            tools: localRes.toolsUsed,
            isHold: Boolean(localRes.holdInfo),
          };
          if (exists) {
            return prev.map((m) => (m.id === assistantMsgId ? nextBubble : m));
          }
          return [...prev, nextBubble];
        });
        if ((fromVoice || isVoiceActive) && !voiceListeningRef.current) {
          void speakVoiceReply(localRes.reply, undefined, myEpoch);
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (activeTurnIdRef.current === turnId) {
          activeTurnIdRef.current = null;
        }
        if (turnEpochRef.current === myEpoch) {
          inFlightRef.current = false;
          setLoading(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input, loading, whatsappView, sessionId, sessionToken, isVoiceActive, onHoldUpdate, speakVoiceReply, interruptActiveTurn, stopVoiceReply, selectedCallerIdx, customName, customPhone, messages],
  );

  const startRecorderCapture = useCallback(async () => {
    stopMicAndRecognition();
    const abort = new AbortController();
    micGetUserMediaAbortRef.current = abort;
    setVoiceTranscript('');
    setMicRecordingMode(true);
    setVoiceListening(true);
    setVoiceHint('Recording audio — tap the orb again when finished speaking.');

    try {
      const session = await startMicCaptureSession({
        deviceId: selectedDeviceId || undefined,
        enableRecorder: true,
        onLevel: setVoiceLevel,
        onTrackEnded: () => {
          setVoiceListening(false);
          setMicRecordingMode(false);
          setVoiceLevel(0);
          micCaptureRef.current = null;
          setVoiceHint('Microphone disconnected. Reconnect your mic and tap the orb to retry.');
        },
        onTrackMuted: (isMuted) => {
          if (isMuted) {
            setVoiceHint('Microphone was muted by system/hardware.');
          }
        },
        signal: abort.signal,
      });
      if (abort.signal.aborted) {
        session.cancel();
        return;
      }
      micCaptureRef.current = session;
      // Refresh device labels now that permission was granted
      void enumerateAudioInputs().then((list) => {
        if (list.length > 0) setAudioDevices(list);
      });
    } catch (err) {
      if (isAbortError(err)) return;
      setMicRecordingMode(false);
      setVoiceListening(false);
      setVoiceLevel(0);
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setVoiceHint('Microphone access was blocked. Allow mic permission in browser settings, or type below.');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setVoiceHint('No microphone found. Check your mic input, or type below.');
      } else {
        setVoiceHint('Voice input is not available in this browser. You can still type and hear replies.');
      }
    } finally {
      if (micGetUserMediaAbortRef.current === abort) {
        micGetUserMediaAbortRef.current = null;
      }
    }
  }, [selectedDeviceId, stopMicAndRecognition]);

  const stopAndTranscribeRecorder = useCallback(async () => {
    const capture = micCaptureRef.current;
    micCaptureRef.current = null;
    setMicRecordingMode(false);
    setVoiceListening(false);
    setVoiceLevel(0);

    if (!capture) {
      setVoiceHint('No speech detected — tap to retry');
      return;
    }

    const result = await capture.stop();
    if (result.tooShort || !result.blob) {
      setVoiceHint('No speech detected — tap to retry');
      return;
    }

    if (sessionToken === 'local_concierge') {
      setVoiceHint('Offline mode: server speech transcription is unavailable. Type below or use a browser with Web Speech.');
      return;
    }

    setVoiceHint('Transcribing your voice…');
    try {
      const stt = await api.transcribeVoiceAudio(
        result.blob,
        consentLang,
        sessionId,
        sessionToken,
      );
      if (stt.empty_speech || !stt.transcript.trim()) {
        setVoiceHint('No speech detected — tap to retry');
        return;
      }
      if (stt.detected_language) {
        setDetectedLangLabel(stt.detected_language);
      }
      setVoiceTranscript(stt.transcript.trim());
      setVoiceHint('Checking live availability and safety rules…');
      await handleSend(stt.transcript.trim(), true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Speech recognition unavailable.';
      if (/offline|unavailable|503|failed to fetch/i.test(msg)) {
        setVoiceHint('Server speech transcription is offline — type your message below or use Chrome/Edge for browser voice input.');
      } else {
        setVoiceHint(`${msg} You can tap to retry or type below.`);
      }
    }
  }, [consentLang, sessionId, sessionToken, handleSend]);

  const startVoiceListen = useCallback(async () => {
    // Barge-in: stop TTS and abort any active response before opening mic
    if (inFlightRef.current || loading) {
      interruptActiveTurn();
    } else {
      stopVoiceReply();
    }

    const perm = await queryMicPermission();
    if (perm === 'denied') {
      setVoiceHint('Microphone access was blocked. Allow mic permission in browser settings, or type below.');
      return;
    }

    const browser = window as typeof window & {
      SpeechRecognition?: new () => BrowserRecognition;
      webkitSpeechRecognition?: new () => BrowserRecognition;
    };
    const Recognition = browser.SpeechRecognition || browser.webkitSpeechRecognition;

    if (!Recognition) {
      if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined') {
        await startRecorderCapture();
      } else {
        setVoiceHint('Voice input is not available in this browser. You can still type and hear replies.');
      }
      return;
    }

    const recognition = new Recognition();
    recognition.lang =
      consentLang === 'hindi' ? 'hi-IN' : consentLang === 'english' ? 'en-US' : 'en-IN';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognitionRef.current = recognition;

    let finalTranscript = '';
    let latestTranscript = '';
    let hadError = false;
    let switchedToRecorder = false;

    setVoiceTranscript('');
    setVoiceListening(true);
    setVoiceHint('Listening — speak naturally.');

    // Optionally attach getUserMedia RMS meter + disconnect monitor if available
    if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
      const meterAbort = new AbortController();
      micGetUserMediaAbortRef.current = meterAbort;
      void startMicCaptureSession({
        deviceId: selectedDeviceId || undefined,
        enableRecorder: false,
        onLevel: setVoiceLevel,
        onTrackEnded: () => {
          if (recognitionRef.current === recognition) {
            try {
              recognition.stop();
            } catch {
              // ignore
            }
          }
          setVoiceListening(false);
          setVoiceLevel(0);
          setVoiceHint('Microphone disconnected. Reconnect your mic and tap the orb to retry.');
        },
        signal: meterAbort.signal,
      })
        .then((session) => {
          if (recognitionRef.current !== recognition || meterAbort.signal.aborted) {
            session.cancel();
            return;
          }
          micCaptureRef.current = session;
        })
        .catch(() => {
          // Live level meter is progressive enhancement; Web Speech works without it
        });
    }

    recognition.onresult = (event) => {
      const segments: string[] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        const seg = event.results[index]?.[0]?.transcript?.trim();
        if (seg) segments.push(seg);
        if (event.results[index]?.isFinal) {
          finalTranscript = segments.join(' ');
        }
      }
      latestTranscript = segments.join(' ').trim();
      setVoiceTranscript(latestTranscript);
    };

    recognition.onerror = (event) => {
      hadError = true;
      setVoiceListening(false);
      if (micCaptureRef.current) {
        micCaptureRef.current.cancel();
        micCaptureRef.current = null;
      }
      setVoiceLevel(0);

      if (
        (event.error === 'network' || event.error === 'service-not-allowed') &&
        typeof navigator !== 'undefined' &&
        typeof navigator.mediaDevices?.getUserMedia === 'function' &&
        typeof MediaRecorder !== 'undefined'
      ) {
        switchedToRecorder = true;
        recognitionRef.current = null;
        void startRecorderCapture();
        return;
      }

      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setVoiceHint('Microphone access was blocked. Allow mic permission in browser settings, or type below.');
      } else if (event.error === 'audio-capture') {
        setVoiceHint('No microphone found. Check your mic input, or type below.');
      } else {
        setVoiceHint('No speech detected. Tap the orb and speak clearly.');
      }
    };

    recognition.onend = () => {
      if (switchedToRecorder) return;
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      if (micGetUserMediaAbortRef.current) {
        micGetUserMediaAbortRef.current.abort();
        micGetUserMediaAbortRef.current = null;
      }
      if (micCaptureRef.current) {
        micCaptureRef.current.cancel();
        micCaptureRef.current = null;
      }
      setVoiceListening(false);
      setVoiceLevel(0);

      const spoken = finalTranscript.trim() || latestTranscript.trim();
      if (spoken) {
        setVoiceHint('Checking live availability and safety rules…');
        void handleSend(spoken, true);
      } else if (!hadError) {
        setVoiceHint('No speech detected. Tap the orb to try again.');
      }
    };

    try {
      recognition.start();
    } catch {
      stopMicAndRecognition();
      setVoiceHint('Unable to start the microphone. Please try again.');
    }
  }, [
    loading,
    interruptActiveTurn,
    stopVoiceReply,
    consentLang,
    selectedDeviceId,
    startRecorderCapture,
    handleSend,
    stopMicAndRecognition,
  ]);

  startListeningRef.current = () => {
    void startVoiceListen();
  };

  const toggleVoiceListen = () => {
    if (voiceListening) {
      if (micRecordingMode) {
        void stopAndTranscribeRecorder();
        return;
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        return;
      }
      stopMicAndRecognition();
      return;
    }
    void startVoiceListen();
  };

  const switchToBrowserVoiceOrb = async () => {
    await disconnectLivekit();
    setLivekitRoom(null);
    await startSession(selectedCallerIdx, 'voice');
    setVoiceHint('Switched to Browser Voice Orb. Tap the orb to speak.');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      {/* Left: Guided Setup (Guest Profile, WhatsApp & Voice) */}
      <div className="panel space-y-5">
        <div>
          <h2 className="text-xs uppercase tracking-[0.14em] muted flex items-center gap-2 mb-1.5">
            <Sparkles className="w-4 h-4 text-[var(--sun)]" aria-hidden="true" />
            1. Choose Guest &amp; Channel
          </h2>
          <p className="text-sm text-[var(--ink-2)]">
            Test 24×7 English &amp; Hinglish enquiries—verified packages, after-hours booking
            capture, 15-minute seat holds, and human staff escalation.
          </p>
        </div>

        <div className="space-y-3">
          <div className="field">
            <label htmlFor="synthetic-caller-select">Guest Profile</label>
            <select
              id="synthetic-caller-select"
              aria-label="Synthetic Caller"
              value={selectedCallerIdx}
              onChange={(e) => {
                interruptActiveTurn();
                stopMicAndRecognition();
                closeVoiceWs();
                void disconnectLivekit();
                setSelectedCallerIdx(Number(e.target.value));
                setSessionId(null);
                setSessionToken(null);
                setActiveHold(null);
                setError(null);
                setLastFailedText(null);
                setMessages([]);
                setIsVoiceActive(false);
                setLivekitRoom(null);
                setVoiceTranscript('');
                lastSubmitRef.current = { text: '', at: 0 };
              }}
            >
              {SYNTHETIC_CALLERS.map((c, idx) => (
                <option key={c.phone} value={idx}>
                  {c.label}
                </option>
              ))}
              <option value={-1}>+ Custom Guest (New Entry)</option>
            </select>
          </div>
          {selectedCallerIdx === -1 && (
            <div className="grid grid-cols-1 gap-2 p-2.5 rounded-xl border border-[var(--line)]" style={{ background: 'var(--paper)' }} data-testid="custom-guest-fields">
              <div className="field">
                <label htmlFor="custom-guest-name" className="text-xs">Guest Name</label>
                <input
                  id="custom-guest-name"
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="e.g. Rahul Sharma"
                />
              </div>
              <div className="field">
                <label htmlFor="custom-guest-phone" className="text-xs">Phone Number</label>
                <input
                  id="custom-guest-phone"
                  type="tel"
                  value={customPhone}
                  onChange={(e) => setCustomPhone(e.target.value)}
                  placeholder="+91 98..."
                />
              </div>
            </div>
          )}
          <div className="field">
            <label htmlFor="voice-language-select" className="text-xs">
              Voice &amp; Detection Language
            </label>
            <select
              id="voice-language-select"
              aria-label="Voice Language"
              data-testid="voice-language-select"
              value={voiceLang}
              onChange={(e) => {
                const next = e.target.value;
                setVoiceLang(next);
                try {
                  window.localStorage.setItem('okghumo_voice_lang', next);
                } catch {
                  // ignore storage errors
                }
                if (next === 'en') setConsentLang('english');
                else if (next === 'hinglish' || next === 'hi' || next === 'auto') setConsentLang('hinglish');
              }}
            >
              {VOICE_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => startSession(selectedCallerIdx, 'chat')}
              disabled={loading}
              className="btn sun sm flex-1 min-w-[132px] whitespace-nowrap"
            >
              Start Web Chat
            </button>
            <a
              href={buildWhatsAppUrl(
                input.trim() || getActiveCaller().prompt || 'Hi OkGhumo! Please help me check live adventure slots.',
                waNumber || businessNumber,
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="btn wa sm flex-1 min-w-[148px] whitespace-nowrap"
              data-testid="receptionist-open-whatsapp"
            >
              <WhatsAppIcon className="w-4 h-4 shrink-0" />
              <span>WhatsApp</span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="rounded-xl border border-[var(--line)] p-3.5 space-y-2.5" style={{ background: 'var(--paper)' }}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.1em] muted flex items-center gap-1.5">
              <Mic className="w-3.5 h-3.5 text-[var(--sun)]" aria-hidden="true" />
              2. Voice Assistant (LiveKit + Gemini Live)
            </span>
            <span className={`pill ${voiceMode === 'LIVE' ? 'ok' : 'low'}`}>{voiceMode}</span>
          </div>
          <p className="text-xs text-[var(--ink-2)]">
            Allow recording consent to speak in your browser or receive an AI phone call.
          </p>

          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Voice language selection">
            {(
              [
                { id: 'auto', label: 'Auto' },
                { id: 'hinglish', label: 'Hinglish' },
                { id: 'english', label: 'English' },
                { id: 'hindi', label: 'Hindi' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={consentLang === opt.id}
                onClick={() => setConsentLang(opt.id)}
                className={`chip${consentLang === opt.id ? ' on' : ''}`}
              >
                {opt.label}
              </button>
            ))}
            {detectedLangLabel ? (
              <span className="pill ok text-[11px]" aria-live="polite">
                Detected: {detectedLangLabel}
              </span>
            ) : null}
          </div>

          <p className="note text-[var(--ink-2)]">{consentPrompt}</p>

          <label className="check cursor-pointer">
            <input
              type="checkbox"
              checked={consentGiven}
              onChange={(e) => setConsentGiven(e.target.checked)}
            />
            <span>I agree to voice recording for booking &amp; safety accuracy</span>
          </label>

          {audioDevices.length > 0 && (
            <div className="field">
              <label htmlFor="voice-mic-select" className="text-xs">Microphone device</label>
              <select
                id="voice-mic-select"
                aria-label="Microphone device"
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
              >
                {audioDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              data-testid="livekit-voice-btn"
              disabled={livekitConnecting || !consentGiven}
              onClick={async () => {
                if (livekitConnected && livekitRoomRef.current) {
                  await disconnectLivekit();
                  setVoiceHint('LiveKit voice room disconnected.');
                  return;
                }
                await disconnectLivekit();
                const caller = getActiveCaller();
                setLivekitConnecting(true);
                setError(null);
                try {
                  const res = await api.createLivekitToken({
                    phone: caller.phone,
                    name: caller.name,
                    consent_given: consentGiven,
                    consent_lang: consentLang,
                  });
                  setSessionId(res.session_id);
                  setSessionToken(res.session_token);
                  setLivekitRoom({ room_name: res.room_name, livekit_url: res.livekit_url, mode: res.voice_mode });
                  setIsVoiceActive(true);
                  setWhatsappView(false);

                  try {
                    const { Room, RoomEvent, Track } = await import('livekit-client');
                    if (livekitRoomRef.current) {
                      await livekitRoomRef.current.disconnect();
                      livekitRoomRef.current = null;
                    }
                    const room = new Room({ adaptiveStream: true, dynacast: true });
                    room.on(RoomEvent.TrackSubscribed, (track) => {
                      if (track.kind === Track.Kind.Audio && livekitAudioRef.current) {
                        track.detach();
                        track.attach(livekitAudioRef.current);
                        void livekitAudioRef.current.play().catch(() => {});
                      }
                    });
                    room.on(RoomEvent.ParticipantConnected, () => {
                      clearLivekitTimer();
                      setLivekitAgentWaiting(false);
                      setVoiceHint('LiveKit agent joined. Speak naturally in Hindi, English, or Hinglish.');
                    });
                    room.on(RoomEvent.TranscriptionReceived, (segments, participant) => {
                      const text = segments
                        .map((s) => s.text)
                        .join(' ')
                        .trim();
                      if (!text) return;
                      const isLocal = participant?.isLocal ?? false;
                      setMessages((prev) => {
                        const segId = `lk_${segments[0]?.id || Date.now()}_${isLocal ? 'u' : 'a'}`;
                        const existing = prev.find((m) => m.id === segId);
                        if (existing) {
                          return prev.map((m) => (m.id === segId ? { ...m, text } : m));
                        }
                        return [
                          ...prev,
                          {
                            id: segId,
                            role: isLocal ? 'customer' : 'assistant',
                            text,
                          },
                        ];
                      });
                    });
                    room.on(RoomEvent.DataReceived, (payload, participant) => {
                      try {
                        const decoded = new TextDecoder().decode(payload);
                        const parsed = JSON.parse(decoded) as { text?: string; role?: string };
                        if (parsed.text) {
                          const role =
                            parsed.role === 'customer' || participant?.isLocal ? 'customer' : 'assistant';
                          setMessages((prev) => [
                            ...prev,
                            { id: `lk_data_${Date.now()}`, role, text: parsed.text! },
                          ]);
                        }
                      } catch {
                        // ignore non-JSON data messages
                      }
                    });
                    room.on(RoomEvent.TrackUnsubscribed, (track) => {
                      if (track.kind === Track.Kind.Audio) {
                        track.detach();
                      }
                    });
                    room.on(RoomEvent.Reconnecting, () => {
                      setLivekitReconnecting(true);
                      setVoiceHint('Reconnecting to LiveKit voice room…');
                    });
                    room.on(RoomEvent.Reconnected, () => {
                      setLivekitReconnecting(false);
                      setVoiceHint('Reconnected! Speak naturally in Hindi, English, or Hinglish.');
                    });
                    room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
                      const localIsSpeaking = speakers.some((s) => s.identity === room.localParticipant.identity);
                      const agentIsSpeaking = speakers.some((s) => s.identity !== room.localParticipant.identity);
                      setVoiceListening(localIsSpeaking);
                      setVoiceSpeaking(agentIsSpeaking);
                    });
                    room.on(RoomEvent.MediaDevicesError, (deviceErr) => {
                      const msg = deviceErr instanceof Error ? deviceErr.message : 'Microphone or audio device error.';
                      setError(`Audio device error: ${msg}`);
                    });
                    room.on(RoomEvent.Disconnected, () => {
                      clearLivekitTimer();
                      room.removeAllListeners();
                      setLivekitConnected(false);
                      setLivekitAgentWaiting(false);
                      setLivekitReconnecting(false);
                      setLivekitMuted(false);
                      setVoiceListening(false);
                      setVoiceSpeaking(false);
                      if (livekitAudioRef.current) {
                        livekitAudioRef.current.srcObject = null;
                      }
                      livekitRoomRef.current = null;
                    });
                    await room.connect(res.livekit_url, res.participant_token);
                    if (typeof room.startAudio === 'function') {
                      await room.startAudio().catch(() => {});
                    }
                    livekitRoomRef.current = room;
                    await room.localParticipant.setMicrophoneEnabled(
                      true,
                      selectedDeviceId ? { deviceId: selectedDeviceId } : undefined,
                    );
                    setLivekitConnected(true);
                    setLivekitMuted(false);
                    if (room.remoteParticipants && room.remoteParticipants.size > 0) {
                      setLivekitAgentWaiting(false);
                      setVoiceHint('Connected to LiveKit + Gemini Live room. Speak naturally in Hindi, English, or Hinglish.');
                    } else {
                      setVoiceHint('Connected to LiveKit room — waiting for AI voice worker…');
                      livekitAgentTimerRef.current = window.setTimeout(() => {
                        if (livekitRoomRef.current === room && (!room.remoteParticipants || room.remoteParticipants.size === 0)) {
                          setLivekitAgentWaiting(true);
                          setVoiceHint('No LiveKit voice worker joined yet. You can switch to Browser Voice Orb.');
                        }
                      }, 6000);
                    }
                  } catch (rtcErr) {
                    clearLivekitTimer();
                    try {
                      await livekitRoomRef.current?.disconnect();
                    } catch {
                      // ignore disconnect error
                    }
                    livekitRoomRef.current = null;
                    const rawMsg = rtcErr instanceof Error ? rtcErr.message : 'WebRTC mic/room connection failed.';
                    const friendlyMsg = /notallowed|permission|denied/i.test(rawMsg)
                      ? 'Microphone permission denied. Please allow mic access in your browser and try again.'
                      : rawMsg;
                    setLivekitConnected(false);
                    setLivekitRoom({
                      room_name: res.room_name,
                      livekit_url: res.livekit_url,
                      mode: res.voice_mode,
                      error: `Room token minted, but WebRTC audio failed: ${friendlyMsg}`,
                    });
                  }
                } catch (err) {
                  const msg = err instanceof Error ? err.message : 'LiveKit room connection failed.';
                  if (/not configured|failed to fetch|networkerror|load failed|unexpected response|503/i.test(msg)) {
                    await startSession(selectedCallerIdx, 'voice');
                    setLivekitRoom({
                      room_name: `browser-voice-${selectedCallerIdx}`,
                      livekit_url: 'Browser Web Speech + OkGhumo AI',
                      mode: 'SIMULATED',
                    });
                  } else {
                    setError(msg);
                    setLivekitRoom({ room_name: 'UNAVAILABLE', livekit_url: '', mode: voiceMode, error: msg });
                  }
                } finally {
                  setLivekitConnecting(false);
                }
              }}
              className="btn sun sm block"
              title={!consentGiven ? 'Check the recording consent box above first' : 'Connect to LiveKit Agents + Gemini Live voice room'}
            >
              {livekitConnecting ? 'Connecting LiveKit…' : livekitConnected ? 'Disconnect LiveKit Voice' : 'Start LiveKit + Gemini Live'}
            </button>

            <audio ref={livekitAudioRef} autoPlay playsInline className="hidden" />

            {livekitConnected && (
              <button
                type="button"
                data-testid="livekit-mute-btn"
                onClick={async () => {
                  const nextMuted = !livekitMuted;
                  try {
                    await livekitRoomRef.current?.localParticipant?.setMicrophoneEnabled(!nextMuted);
                    setLivekitMuted(nextMuted);
                    setVoiceHint(nextMuted ? 'Microphone muted.' : 'Microphone live — speak naturally.');
                  } catch {
                    setError('Unable to toggle microphone state.');
                  }
                }}
                className="btn ghost sm block"
              >
                {livekitMuted ? 'Unmute Mic' : 'Mute Mic'}
              </button>
            )}

            <button
              type="button"
              onClick={() => startSession(selectedCallerIdx, 'voice')}
              disabled={loading || !consentGiven}
              className="btn ghost sm block"
            >
              {consentGiven ? 'Start Browser Voice Orb' : 'Confirm consent for voice'}
            </button>
          </div>

          {livekitRoom && (
            <div className="text-xs p-2.5 rounded-xl border border-[var(--line)] space-y-1.5" style={{ background: 'var(--card)' }} data-testid="livekit-room-status">
              <div className="flex items-center justify-between gap-2">
                <strong>LiveKit Room: {livekitRoom.room_name}</strong>
                <span className="pill">{livekitRoom.mode}</span>
              </div>
              {livekitRoom.error ? (
                <p style={{ color: 'var(--bad)' }}>{livekitRoom.error}</p>
              ) : (
                <p className="mt-1 muted">
                  {livekitReconnecting
                    ? 'Reconnecting WebRTC audio…'
                    : livekitConnected
                      ? voiceSpeaking
                        ? 'AI Speaking (interrupt anytime)'
                        : voiceListening
                          ? 'Listening to you…'
                          : 'Live WebRTC audio active'
                      : 'Gemini Live + LiveKit Agents ready'}{' '}
                  ({livekitRoom.livekit_url})
                </p>
              )}
              {(livekitAgentWaiting || livekitRoom.error) && (
                <button
                  type="button"
                  onClick={() => void switchToBrowserVoiceOrb()}
                  className="voice-livekit-fallback"
                >
                  Switch to Browser Voice Orb
                </button>
              )}
            </div>
          )}
        </div>

        <details className="border-t border-[var(--line)] pt-3">
          <summary className="text-xs font-semibold uppercase tracking-[0.1em] muted cursor-pointer">
            Sample Questions ({QUICK_PROMPTS.length})
          </summary>
          <div className="flex flex-wrap gap-1.5 mt-2.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => handleSend(q)}
                className="chip text-left text-xs"
              >
                {q}
              </button>
            ))}
          </div>
        </details>
      </div>

      {/* Right: Customer Chat Interface */}
      <div className="lg:col-span-2 panel flex flex-col min-h-[520px] lg:h-[660px] !p-0 overflow-hidden">
        <div className="px-6 py-4 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="!mb-0.5 text-[24px]">OkGhumo AI Receptionist</h2>
            <p className="text-xs muted">
              {sessionId
                ? `Oki · Your AI Travel Companion · Active Session: ${sessionId}`
                : 'Meet Oki — Your AI Travel Companion · Select a caller or type a message to begin'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isVoiceActive && (
              <div className="pill ok voice-meter" title="Voice active" aria-label="Voice activity meter">
                {METER_BASE_BARS.map((baseH, i) => {
                  const barHeight = voiceListening
                    ? Math.round(6 + voiceLevel * (baseH + 4))
                    : voiceSpeaking
                    ? baseH
                    : 6;
                  return (
                    <span
                      key={i}
                      className={`voice-meter-bar${voiceSpeaking ? ' is-animating' : ''}`}
                      style={{ height: `${barHeight}px`, animationDelay: `${i * 120}ms` }}
                    />
                  );
                })}
                <span className="ml-1">Voice Live</span>
              </div>
            )}
            {(sessionId || messages.length > 0) && (
              <button
                type="button"
                onClick={resetSession}
                className="chip text-xs"
                aria-label="Clear session"
                title="Reset current conversation"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Clear
              </button>
            )}
            <button
              type="button"
              aria-pressed={!whatsappView}
              onClick={() => setWhatsappView(false)}
              className={`chip${!whatsappView ? ' on' : ''}`}
            >
              Web Chat
            </button>
          </div>

          {isVoiceActive && (
            <section className="voice-agent" aria-label="OkGhumo voice agent">
              <div className="voice-agent-main">
                <button
                  type="button"
                  className={`voice-agent-orb${voiceListening ? ' is-listening' : ''}${voiceSpeaking ? ' is-speaking' : ''}${loading ? ' is-thinking' : ''}`}
                  onClick={toggleVoiceListen}
                  aria-pressed={voiceListening}
                  aria-label={voiceListening ? 'Stop listening' : 'Speak with OkGhumo'}
                >
                  <span className="voice-agent-ripple" />
                  <span className="voice-agent-core">
                    {voiceListening ? <MicOff className="w-5 h-5" /> : voiceSpeaking ? <Volume2 className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  </span>
                </button>
                <div className="voice-agent-copy" aria-live="polite">
                  <strong>
                    {voiceListening
                      ? micRecordingMode
                        ? 'Recording'
                        : 'Listening'
                      : voiceSpeaking
                      ? 'Speaking'
                      : loading
                      ? 'Thinking'
                      : 'Voice concierge ready'}
                  </strong>
                  <span>{voiceTranscript || voiceHint}</span>
                </div>
                {(voiceListening || voiceSpeaking || loading) && (
                  <button
                    type="button"
                    className="voice-agent-stop"
                    onClick={() => {
                      interruptActiveTurn();
                      stopMicAndRecognition();
                      setVoiceHint('Stopped. Tap the orb to speak again.');
                    }}
                    aria-label="Stop voice agent"
                  >
                    <Square className="w-3.5 h-3.5" aria-hidden="true" />
                    Stop
                  </button>
                )}
              </div>

              <div className="voice-settings-row" role="group" aria-label="Voice playback settings">
                <button
                  type="button"
                  className={`voice-mini-btn${handsFree ? ' is-on' : ''}`}
                  aria-pressed={handsFree}
                  onClick={() => setHandsFree((prev) => !prev)}
                >
                  Hands-free: {handsFree ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  className={`voice-mini-btn${autoSpeak ? ' is-on' : ''}`}
                  aria-pressed={autoSpeak}
                  onClick={() => {
                    setAutoSpeak((prev) => {
                      if (prev) stopVoiceReply();
                      return !prev;
                    });
                  }}
                >
                  Auto-speak: {autoSpeak ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  className={`voice-mini-btn${muted ? ' is-on' : ''}`}
                  aria-pressed={muted}
                  aria-label={muted ? 'Unmute voice output' : 'Mute voice output'}
                  onClick={() => {
                    setMuted((prev) => {
                      if (!prev) stopVoiceReply();
                      return !prev;
                    });
                  }}
                >
                  {muted ? <VolumeX className="w-3.5 h-3.5" aria-hidden="true" /> : <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />}
                  {muted ? 'Muted' : 'Audio On'}
                </button>
                <label className="voice-speed-label">
                  <span>Speed</span>
                  <select
                    aria-label="Speech speed"
                    value={speechSpeed}
                    onChange={(e) => setSpeechSpeed(Number(e.target.value))}
                  >
                    <option value={0.85}>0.85x</option>
                    <option value={1}>1.0x</option>
                    <option value={1.15}>1.15x</option>
                    <option value={1.25}>1.25x</option>
                  </select>
                </label>
              </div>
            </section>
          )}

          {activeHold && (
            <div className="note warn w-full flex flex-wrap items-center justify-between gap-2 !py-2 !px-3.5 text-xs font-semibold">
              <span className="flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Temporary Hold: {String(activeHold.hold_id)} ({String(activeHold.seats)} seats, Not Confirmed)
              </span>
              <a
                href={buildWhatsAppUrl(
                  buildHoldShareMessage(activeHold),
                  waNumber || businessNumber,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="pill ok hover:opacity-90"
                data-testid="send-hold-whatsapp"
              >
                <WhatsAppIcon className="w-3.5 h-3.5" />
                Send Hold to WhatsApp
              </a>
            </div>
          )}
        </div>

        <div
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label="Conversation transcript"
          className="flex-1 overflow-y-auto p-6 space-y-3.5"
          style={{
            background: whatsappView ? '#efeae2' : 'var(--card)',
          }}
        >
          {whatsappView && (
            <div className="flex justify-center">
              <span className="pill ok text-[11px]">
                <WhatsAppIcon className="w-3 h-3" />
                Live WhatsApp Webhook Simulator · Grounded in MongoDB
              </span>
            </div>
          )}
          {messages.length === 0 && (
            <div className="empty mt-10">
              Namaste! Ask 24×7 in English or Hinglish about verified packages like 16km Rafting
              (INR 1,000) or 83m Bungee (INR 4,300). Share your activity, group size, and timing
              to check live slots, place a 15-minute hold, or escalate to human staff.
            </div>
          )}

          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${
                m.role === 'customer'
                  ? 'justify-end'
                  : m.role === 'system'
                  ? 'justify-center'
                  : 'justify-start'
              }`}
            >
              {m.role === 'system' ? (
                <span className="pill">{m.text}</span>
              ) : (
                <div
                  data-tools={m.tools?.join(',') || undefined}
                  className="max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed"
                  style={
                    m.role === 'customer'
                      ? whatsappView
                        ? { background: '#1f5c41', color: '#fff' }
                        : { background: 'var(--ink)', color: 'var(--paper)' }
                      : {
                          background: whatsappView ? '#fff' : 'var(--paper)',
                          border: '1px solid var(--line)',
                          color: 'var(--ink)',
                        }
                  }
                >
                  <p className="whitespace-pre-wrap">{m.text.replace(/\s*\(Approved FAQ:\s*[^)]+\)\s*/gi, '').trim()}</p>
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="text-xs muted italic">
              Checking authoritative backend state…
            </div>
          )}
          <div ref={transcriptEndRef} />
        </div>

        {error && (
          <div className="mx-5 mb-2 note err flex items-center justify-between gap-2 text-xs font-medium" role="alert">
            <span className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </span>
            {lastFailedText && !loading && (
              <button
                type="button"
                onClick={() => void handleSend(lastFailedText)}
                className="voice-retry-btn"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Retry
              </button>
            )}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="p-4 border-t border-[var(--line)] flex gap-3 items-center"
        >
          <div className="field flex-1">
            <label htmlFor="receptionist-input" className="sr">
              Message the OkGhumo AI Receptionist
            </label>
            <input
              id="receptionist-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask in English or Hinglish — prices, slots, holds, safety..."
            />
          </div>
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="btn sun"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
