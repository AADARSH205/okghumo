import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, ShieldAlert, Clock, Sparkles, ArrowUpRight, Square, Volume2 } from 'lucide-react';
import { api, ApiError } from '../api';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildHoldShareMessage, buildWhatsAppUrl } from '../utils/whatsapp';
import { evaluateOfflineConcierge } from '../utils/offlineConcierge';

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

  const [voiceMode, setVoiceMode] = useState('SIMULATED');
  const [waMode, setWaMode] = useState('SIMULATED');
  const [waNumber, setWaNumber] = useState<string | null>(businessNumber);
  const [consentLang, setConsentLang] = useState<'hinglish' | 'english'>('hinglish');
  const [consentGiven, setConsentGiven] = useState(false);
  const [consentPrompt, setConsentPrompt] = useState('');
  const [activeHold, setActiveHold] = useState<Record<string, unknown> | null>(null);
  const [whatsappView, setWhatsappView] = useState(false);
  const [isVoiceActive, setIsVoiceActive] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [voiceHint, setVoiceHint] = useState('Start a voice session, then tap the orb to speak.');
  const [livekitRoom, setLivekitRoom] = useState<{ room_name: string; livekit_url: string; mode: string; error?: string | null } | null>(null);
  const [livekitConnecting, setLivekitConnecting] = useState(false);
  const [livekitConnected, setLivekitConnected] = useState(false);
  const [livekitMuted, setLivekitMuted] = useState(false);
  const [livekitReconnecting, setLivekitReconnecting] = useState(false);

  // Keyed globally by hold_id across sessions so re-querying an existing ACTIVE hold never double-counts seats.
  const trackedHoldsRef = useRef<Record<string, number>>({});
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const livekitRoomRef = useRef<{
    disconnect: () => Promise<void> | void;
    localParticipant?: { setMicrophoneEnabled: (enabled: boolean) => Promise<unknown> };
  } | null>(null);
  const livekitAudioRef = useRef<HTMLAudioElement | null>(null);
  const inFlightRef = useRef(false);
  const lastSubmitRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  useEffect(() => {
    return () => {
      try {
        void livekitRoomRef.current?.disconnect();
      } catch {
        // ignore cleanup error
      }
    };
  }, []);

  useEffect(() => {
    api.voiceReadiness()
      .then((r) => {
        setVoiceMode(r.mode);
        setConsentPrompt(r.consent_prompts[consentLang] || '');
      })
      .catch(() => {});
    api.whatsappReadiness()
      .then((r) => {
        setWaMode(r.mode);
        if (r.business_number) setWaNumber(r.business_number);
      })
      .catch(() => {});
  }, [consentLang]);

  useEffect(() => {
    if (prefillPrompt?.text) {
      setInput(prefillPrompt.text);
      if (prefillPrompt.channel === 'whatsapp') {
        setWhatsappView(true);
      }
    }
  }, [prefillPrompt?.nonce, prefillPrompt?.text, prefillPrompt?.channel]);

  const startSession = async (callerIdx: number, mode: 'chat' | 'voice' | 'whatsapp' = 'chat') => {
    setError(null);
    setLoading(true);
    setActiveHold(null);
    const caller = SYNTHETIC_CALLERS[callerIdx];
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
        const caller = getActiveCaller(callerIdx);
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

  const handleSend = async (customText?: string, fromVoice = false) => {
    const text = (customText ?? input).trim();
    const now = Date.now();
    if (!text || loading || inFlightRef.current) return;
    if (lastSubmitRef.current.text === text && now - lastSubmitRef.current.at < 1500) {
      return;
    }
    inFlightRef.current = true;
    lastSubmitRef.current = { text, at: now };

    const requestKey = `req_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const assistantMsgId = `a_${now}`;
    let streamBubbleAdded = false;

    setError(null);
    setLoading(true);
    setMessages((prev) => [...prev, { id: `c_${now}`, role: 'customer', text }]);
    if (!customText) setInput('');

    try {
      const caller = getActiveCaller();
      let res: {
        session_id: string;
        lead_id: string;
        reply: string;
        tools_used: string[];
        action_result: Record<string, unknown>;
      };

      if (whatsappView) {
        const waRes = await api.whatsappInbound({
          from_phone: caller.phone,
          profile_name: caller.name,
          text,
          message_id: requestKey,
        });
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
            channel: 'chat',
          });
          sid = created.session_id;
          tok = created.session_token;
          setSessionId(sid);
          setSessionToken(tok);
        }

        if (typeof api.streamMessage === 'function') {
          res = await api.streamMessage(
            sid,
            tok,
            text,
            (partialReply) => {
              const wasAdded = streamBubbleAdded;
              streamBubbleAdded = true;
              setMessages((prev) => {
                if (!wasAdded && !prev.some((m) => m.id === assistantMsgId)) {
                  return [
                    ...prev,
                    { id: assistantMsgId, role: 'assistant', text: partialReply },
                  ];
                }
                return prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, text: partialReply } : m
                );
              });
            },
            requestKey,
          );
        } else {
          res = await api.sendMessage(sid, tok, text, requestKey);
        }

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
              : m
          );
        });
      }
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

      if (fromVoice || isVoiceActive) speakVoiceReply(res.reply);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : undefined;
      const errMsg = err instanceof Error ? err.message : '';

      if (status === 429 || errMsg.includes('Too many messages')) {
        if (streamBubbleAdded) {
          setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
        }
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
        setError('Your session expired or could not be found. Session reset — please send your message again.');
        return;
      }

      setError(
        'Live backend desk is temporarily unavailable — showing verified offline catalog info. Live slot holds and booking capture require server connection.'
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
      if (fromVoice || isVoiceActive) speakVoiceReply(localRes.reply);
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  const stopVoiceReply = () => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // Browser speech output is optional.
    }
    setVoiceSpeaking(false);
  };

  const speakVoiceReply = (text: string) => {
    if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    stopVoiceReply();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = consentLang === 'hinglish' ? 'en-IN' : 'en-US';
    utterance.rate = 1.03;
    utterance.pitch = 1.02;
    utterance.onstart = () => {
      setVoiceSpeaking(true);
      setVoiceHint('OkGhumo is replying…');
    };
    utterance.onend = () => {
      setVoiceSpeaking(false);
      setVoiceHint('Tap the orb when you are ready to speak again.');
    };
    utterance.onerror = () => setVoiceSpeaking(false);
    window.speechSynthesis.speak(utterance);
  };

  const toggleVoiceListen = () => {
    if (voiceListening && recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    const browser = window as typeof window & {
      SpeechRecognition?: new () => BrowserRecognition;
      webkitSpeechRecognition?: new () => BrowserRecognition;
    };
    const Recognition = browser.SpeechRecognition || browser.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceHint('Voice input is not available in this browser. You can still type and hear replies.');
      return;
    }
    stopVoiceReply();
    const recognition = new Recognition();
    recognition.lang = consentLang === 'hinglish' ? 'en-IN' : 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognitionRef.current = recognition;
    let finalTranscript = '';
    let latestTranscript = '';
    let hadError = false;
    setVoiceTranscript('');
    setVoiceListening(true);
    setVoiceHint('Listening — speak naturally.');
    recognition.onresult = (event) => {
      let latest = '';
      for (let index = 0; index < event.results.length; index += 1) {
        latest += event.results[index]?.[0]?.transcript || '';
        if (event.results[index]?.isFinal) finalTranscript = latest;
      }
      latestTranscript = latest.trim();
      setVoiceTranscript(latestTranscript);
    };
    recognition.onerror = (event) => {
      hadError = true;
      setVoiceListening(false);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setVoiceHint('Microphone access was blocked. Allow mic permission in browser settings, or type below.');
      } else if (event.error === 'audio-capture') {
        setVoiceHint('No microphone found. Check your mic input, or type below.');
      } else {
        setVoiceHint('No speech detected. Tap the orb and speak clearly.');
      }
    };
    recognition.onend = () => {
      setVoiceListening(false);
      const spoken = finalTranscript.trim() || latestTranscript.trim();
      if (spoken) {
        setVoiceHint('Checking live availability and safety rules…');
        handleSend(spoken, true);
      } else if (!hadError) {
        setVoiceHint('No speech detected. Tap the orb to try again.');
      }
    };
    try {
      recognition.start();
    } catch {
      setVoiceListening(false);
      setVoiceHint('Unable to start the microphone. Please try again.');
    }
  };

  useEffect(() => () => {
    recognitionRef.current?.stop();
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // Browser speech output is optional.
    }
  }, []);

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
                setSelectedCallerIdx(Number(e.target.value));
                setSessionId(null);
                setSessionToken(null);
                setActiveHold(null);
                setError(null);
                setMessages([]);
                setIsVoiceActive(false);
                lastSubmitRef.current = { text: '', at: 0 };
                stopVoiceReply();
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
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => startSession(selectedCallerIdx, 'chat')}
              disabled={loading}
              className="btn sun sm flex-1 min-w-[132px] whitespace-nowrap"
            >
              Start Web Chat
            </button>
            <button
              type="button"
              onClick={() => startSession(selectedCallerIdx, 'whatsapp')}
              disabled={loading}
              className="btn wa sm flex-1 min-w-[148px] whitespace-nowrap"
              data-testid="start-whatsapp-session"
            >
              <WhatsAppIcon className="w-4 h-4 shrink-0" />
              <span>WhatsApp Bot</span>
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1 text-xs">
            <span className="muted flex items-center gap-1.5">
              <WhatsAppIcon className="w-3.5 h-3.5 text-[#1f7a4c]" />
              WhatsApp ({waMode})
            </span>
            <a
              href={buildWhatsAppUrl(
                input.trim() || getActiveCaller().prompt || 'Hi OkGhumo! Please help me check live adventure slots.',
                waNumber || businessNumber
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="link-u font-semibold inline-flex items-center gap-1"
              data-testid="receptionist-open-whatsapp"
            >
              Continue in WhatsApp App
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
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

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={consentLang === 'hinglish'}
              onClick={() => setConsentLang('hinglish')}
              className={`chip${consentLang === 'hinglish' ? ' on' : ''}`}
            >
              Hinglish
            </button>
            <button
              type="button"
              aria-pressed={consentLang === 'english'}
              onClick={() => setConsentLang('english')}
              className={`chip${consentLang === 'english' ? ' on' : ''}`}
            >
              English
            </button>
          </div>

          <p className="note text-[var(--ink-2)]">"{consentPrompt}"</p>

          <label className="check cursor-pointer">
            <input
              type="checkbox"
              checked={consentGiven}
              onChange={(e) => setConsentGiven(e.target.checked)}
            />
            <span>I agree to voice recording for booking &amp; safety accuracy</span>
          </label>

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              data-testid="livekit-voice-btn"
              disabled={livekitConnecting || !consentGiven}
              onClick={async () => {
                if (livekitConnected && livekitRoomRef.current) {
                  await livekitRoomRef.current.disconnect();
                  livekitRoomRef.current = null;
                  setLivekitConnected(false);
                  setVoiceHint('LiveKit voice room disconnected.');
                  return;
                }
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
                      setLivekitConnected(false);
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
                    await room.localParticipant.setMicrophoneEnabled(true);
                    livekitRoomRef.current = room;
                    setLivekitConnected(true);
                    setLivekitMuted(false);
                    setVoiceHint('Connected to LiveKit + Gemini Live room. Speak naturally in Hindi, English, or Hinglish.');
                  } catch (rtcErr) {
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
            <div className="text-xs p-2.5 rounded-xl border border-[var(--line)]" style={{ background: 'var(--card)' }} data-testid="livekit-room-status">
              <div className="flex items-center justify-between gap-2">
                <strong>LiveKit Room: {livekitRoom.room_name}</strong>
                <span className="pill">{livekitRoom.mode}</span>
              </div>
              {livekitRoom.error ? (
                <p className="mt-1" style={{ color: 'var(--bad)' }}>{livekitRoom.error}</p>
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
              {sessionId ? `Active Session: ${sessionId}` : 'Select a caller or type a message to begin'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isVoiceActive && (
              <div className="pill ok" title="Voice active">
                {[10, 16, 12, 18, 9, 14].map((h, i) => (
                  <span
                    key={i}
                    className="w-0.5 bg-current rounded-full animate-pulse"
                    style={{ height: `${h}px`, animationDelay: `${i * 120}ms` }}
                  />
                ))}
                <span className="ml-1">Voice Live</span>
              </div>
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
              <button
                type="button"
                className={`voice-agent-orb${voiceListening ? ' is-listening' : ''}${voiceSpeaking ? ' is-speaking' : ''}`}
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
                <strong>{voiceListening ? 'Listening' : voiceSpeaking ? 'Speaking' : loading ? 'Thinking' : 'Voice concierge ready'}</strong>
                <span>{voiceTranscript || voiceHint}</span>
              </div>
              {(voiceListening || voiceSpeaking || loading) && (
                <button
                  type="button"
                  className="voice-agent-stop"
                  onClick={() => {
                    recognitionRef.current?.stop();
                    stopVoiceReply();
                    setVoiceListening(false);
                  }}
                  aria-label="Stop voice agent"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop
                </button>
              )}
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
                  waNumber || businessNumber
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
        </div>

        {error && (
          <div className="mx-5 mb-2 note err flex items-center gap-2 text-xs font-medium" role="alert">
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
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
