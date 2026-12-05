import { useEffect, useRef, useState } from 'react';
import { Mic, Send, ShieldAlert, Clock, CheckCircle2, Sparkles } from 'lucide-react';
import { api } from '../api';

export interface HoldUpdatePayload {
  slotId: string;
  seatsDelta: number;
}

export interface CustomerReceptionistProps {
  prefillPrompt?: { text: string; nonce: number } | null;
  onHoldUpdate?: (update: HoldUpdatePayload) => void;
}

interface ChatMessage {
  id: string;
  role: 'customer' | 'assistant' | 'system';
  text: string;
  tools?: string[];
  isHold?: boolean;
}

const SYNTHETIC_CALLERS = [
  { label: 'Rohit Verma (6→9 Resize)', phone: '+919800000103', name: 'Rohit Verma', prompt: 'Please hold 6 seats for 10:30 AM rafting' },
  { label: 'Priya Nair (Returning)', phone: '+919800000102', name: 'Priya Nair', prompt: 'Hi, what is my booking status?' },
  { label: 'Kabir Das (38kg Bungee)', phone: '+919800000105', name: 'Kabir Das', prompt: 'Can I book 83m bungee? My weight is 38 kg.' },
  { label: 'Meera Joshi (Pregnancy)', phone: '+919800000104', name: 'Meera Joshi', prompt: 'Hi, I want rafting for 2 people, I am pregnant.' },
  { label: 'Sneha Patel (GoPro FAQ)', phone: '+919800000108', name: 'Sneha Patel', prompt: 'Do you provide GoPro rentals or waterproof phone pouches for rafting?' },
  { label: 'New Guest (Saturday)', phone: '+919800000999', name: 'Demo Guest', prompt: 'Hi, do you have rafting availability for 4 people on Saturday?' },
];

const QUICK_PROMPTS = [
  'Check rafting availability for 6 people',
  'Hold 6 seats at 10:30 AM',
  'Resize my hold to 9 people',
  'Hold 3 seats at 1:00 PM',
];

export default function CustomerReceptionist({
  prefillPrompt = null,
  onHoldUpdate,
}: CustomerReceptionistProps) {
  const [selectedCallerIdx, setSelectedCallerIdx] = useState(0);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [voiceMode, setVoiceMode] = useState('SIMULATED');
  const [consentLang, setConsentLang] = useState<'hinglish' | 'english'>('hinglish');
  const [consentGiven, setConsentGiven] = useState(false);
  const [consentPrompt, setConsentPrompt] = useState('');
  const [activeHold, setActiveHold] = useState<Record<string, unknown> | null>(null);
  const [whatsappView, setWhatsappView] = useState(false);
  const [isVoiceActive, setIsVoiceActive] = useState(false);

  // Keyed globally by hold_id across sessions so re-querying an existing ACTIVE hold never double-counts seats.
  const trackedHoldsRef = useRef<Record<string, number>>({});

  useEffect(() => {
    api.voiceReadiness()
      .then((r) => {
        setVoiceMode(r.mode);
        setConsentPrompt(r.consent_prompts[consentLang] || '');
      })
      .catch(() => {});
  }, [consentLang]);

  useEffect(() => {
    if (prefillPrompt?.text) {
      setInput(prefillPrompt.text);
    }
  }, [prefillPrompt?.nonce, prefillPrompt?.text]);

  const startSession = async (callerIdx: number, asVoice = false) => {
    setError(null);
    setLoading(true);
    setActiveHold(null);
    const caller = SYNTHETIC_CALLERS[callerIdx];
    try {
      if (asVoice) {
        const res = await api.startVoiceSession({
          phone: caller.phone,
          name: caller.name,
          consent_given: consentGiven,
          consent_lang: consentLang,
        });
        setSessionId(res.session_id);
        setSessionToken(res.session_token);
        setIsVoiceActive(true);
        setMessages([
          {
            id: 'sys_1',
            role: 'system',
            text: `Voice session (${res.voice_mode}) started for ${caller.name}. Consent recorded (${consentLang}).`,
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
        setMessages([
          {
            id: 'sys_1',
            role: 'system',
            text: `Private customer session started for ${caller.name} (${res.session_id}).`,
          },
        ]);
      }
      setInput(caller.prompt);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to start session');
    } finally {
      setLoading(false);
    }
  };

  const handleSend = async (customText?: string) => {
    const text = (customText ?? input).trim();
    if (!text || loading) return;

    setError(null);
    setLoading(true);
    setMessages((prev) => [...prev, { id: `c_${Date.now()}`, role: 'customer', text }]);
    if (!customText) setInput('');

    try {
      let sid = sessionId;
      let tok = sessionToken;
      if (!sid || !tok) {
        const caller = SYNTHETIC_CALLERS[selectedCallerIdx];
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

      const res = await api.sendMessage(sid, tok, text);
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

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          tools: res.tools_used,
          isHold: holdUpdated,
        },
      ]);
    } catch (e) {
      setError(
        e instanceof Error
          ? `Let me double-check that with the base camp: ${e.message}`
          : 'Let me double-check that with the base camp. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      {/* Left: Synthetic Caller Simulator & Voice Consent */}
      <div className="panel space-y-6">
        <div>
          <h2 className="text-xs uppercase tracking-[0.14em] muted flex items-center gap-2 mb-2">
            <Sparkles className="w-4 h-4 text-[var(--sun)]" aria-hidden="true" />
            Demo Caller Simulator
          </h2>
          <p className="text-sm text-[var(--ink-2)]">
            Select a synthetic persona to test grounded AI reception, safety rules, and temporary holds.
          </p>
        </div>

        <div className="space-y-3">
          <div className="field">
            <label htmlFor="synthetic-caller-select">Synthetic Caller</label>
            <select
              id="synthetic-caller-select"
              aria-label="Synthetic Caller"
              value={selectedCallerIdx}
              onChange={(e) => setSelectedCallerIdx(Number(e.target.value))}
            >
              {SYNTHETIC_CALLERS.map((c, idx) => (
                <option key={c.phone} value={idx}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => startSession(selectedCallerIdx, false)}
            disabled={loading}
            className="btn block"
          >
            Start Chat Session
          </button>
        </div>

        <div className="border-t border-[var(--line)] pt-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.12em] muted flex items-center gap-1.5">
              <Mic className="w-3.5 h-3.5 text-[var(--sun)]" aria-hidden="true" />
              Voice Channel
            </span>
            <span className="pill low">{voiceMode}</span>
          </div>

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
            <span>Customer grants recording consent</span>
          </label>

          <button
            type="button"
            onClick={() => startSession(selectedCallerIdx, true)}
            disabled={loading}
            className="btn ghost sm block"
          >
            Start Voice Session
          </button>
        </div>

        <div className="border-t border-[var(--line)] pt-4 space-y-2.5">
          <div className="text-xs font-semibold uppercase tracking-[0.1em] muted">
            Quick Scripted Prompts
          </div>
          <div className="flex flex-wrap gap-2">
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
        </div>
      </div>

      {/* Right: Customer Chat Interface */}
      <div className="lg:col-span-2 panel flex flex-col h-[660px] !p-0 overflow-hidden">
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
              aria-pressed={whatsappView}
              onClick={() => setWhatsappView((v) => !v)}
              className={`chip${whatsappView ? ' on' : ''}`}
            >
              {whatsappView ? 'WhatsApp View' : 'Web Chat'}
            </button>
          </div>

          {activeHold && (
            <div className="note warn w-full flex items-center gap-2 !py-2 !px-3.5 text-xs font-semibold">
              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Temporary Hold: {String(activeHold.hold_id)} ({String(activeHold.seats)} seats — Not Confirmed)
            </div>
          )}
        </div>

        <div
          className="flex-1 overflow-y-auto p-6 space-y-3.5"
          style={{
            background: whatsappView ? 'var(--paper-2)' : 'var(--card)',
          }}
        >
          {messages.length === 0 && (
            <div className="empty mt-10">
              Start a session from the simulator or send a message below.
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
                  className="max-w-[82%] rounded-2xl px-4 py-3 text-sm leading-relaxed"
                  style={
                    m.role === 'customer'
                      ? { background: 'var(--ink)', color: 'var(--paper)' }
                      : {
                          background: 'var(--paper)',
                          border: '1px solid var(--line)',
                          color: 'var(--ink)',
                        }
                  }
                >
                  <p className="whitespace-pre-wrap">{m.text}</p>
                  {m.tools && m.tools.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.tools.map((t) => (
                        <span key={t} className="pill ok">
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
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
              placeholder="Ask about availability, temporary holds, safety rules..."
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
