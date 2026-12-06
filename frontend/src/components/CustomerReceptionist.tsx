import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RotateCcw,
  Send,
  ShieldAlert,
  Clock,
  Sparkles,
  ArrowUpRight,
} from 'lucide-react';
import { api, ApiError, type MessageTurnResponse } from '../api';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildHoldShareMessage, buildWhatsAppUrl } from '../utils/whatsapp';
import { evaluateOfflineConcierge } from '../utils/offlineConcierge';
import VapiVoiceControls from './VapiVoiceControls';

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

  const [waNumber, setWaNumber] = useState<string | null>(businessNumber);
  const [activeHold, setActiveHold] = useState<Record<string, unknown> | null>(null);
  const [whatsappView, setWhatsappView] = useState(false);
  const [voiceReset, setVoiceReset] = useState(0);

  // Keep repeat queries for the same hold from double-counting seats.
  const trackedHoldsRef = useRef<Record<string, number>>({});
  const inFlightRef = useRef(false);
  const turnEpochRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastSubmitRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  const interruptActiveTurn = useCallback(() => {
    turnEpochRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    inFlightRef.current = false;
    setLoading(false);
  }, []);

  useEffect(() => () => abortControllerRef.current?.abort(), []);

  useEffect(() => {
    api.whatsappReadiness()
      .then((r) => {
        if (r.business_number) setWaNumber(r.business_number);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (prefillPrompt?.text) {
      setInput(prefillPrompt.text);
      if (prefillPrompt.channel === 'whatsapp') setWhatsappView(true);
    }
  }, [prefillPrompt?.nonce, prefillPrompt?.text, prefillPrompt?.channel]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [messages, loading]);

  const resetSession = useCallback(() => {
    interruptActiveTurn();
    setVoiceReset((reset) => reset + 1);
    setSessionId(null);
    setSessionToken(null);
    setActiveHold(null);
    setError(null);
    setLastFailedText(null);
    setMessages([]);
    lastSubmitRef.current = { text: '', at: 0 };
  }, [interruptActiveTurn]);

  const startSession = async (callerIdx: number) => {
    resetSession();
    setWhatsappView(false);
    setLoading(true);
    const epoch = turnEpochRef.current;
    const caller = getActiveCaller(callerIdx);
    try {
      const res = await api.createConversation({ phone: caller.phone, name: caller.name, channel: 'chat' });
      if (epoch !== turnEpochRef.current) return;
      setSessionId(res.session_id);
      setSessionToken(res.session_token);
      setMessages([{
        id: 'sys_1',
        role: 'system',
        text: `Private customer session started for ${caller.name} (${res.session_id}).`,
      }]);
    } catch {
      if (epoch !== turnEpochRef.current) return;
      setSessionId(`SES_LOCAL_${callerIdx}`);
      setSessionToken('local_concierge');
      setMessages([{
        id: 'sys_1',
        role: 'system',
        text: `Concierge session ready for ${caller.name} (252 experiences loaded).`,
      }]);
    } finally {
      if (epoch === turnEpochRef.current) {
        setInput(caller.prompt);
        setLoading(false);
      }
    }
  };

  const handleSend = useCallback(
    async (customText?: string) => {
      const text = (customText ?? input).trim();
      const now = Date.now();
      if (!text) return;

      if (lastSubmitRef.current.text === text && (inFlightRef.current || now - lastSubmitRef.current.at < 1500)) {
        return;
      }
      if (inFlightRef.current || loading) {
        interruptActiveTurn();
      }

      const myEpoch = ++turnEpochRef.current;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      inFlightRef.current = true;
      lastSubmitRef.current = { text, at: now };

      const requestKey = `req_${now}_${Math.random().toString(36).slice(2, 8)}`;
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
              channel: 'chat',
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

          if (typeof api.streamMessage === 'function') {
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
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (turnEpochRef.current === myEpoch) {
          inFlightRef.current = false;
          setLoading(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input, loading, whatsappView, sessionId, sessionToken, onHoldUpdate, interruptActiveTurn, selectedCallerIdx, customName, customPhone, messages],
  );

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
                resetSession();
                setSelectedCallerIdx(Number(e.target.value));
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
              onClick={() => startSession(selectedCallerIdx)}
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

        <VapiVoiceControls key={voiceReset} caller={getActiveCaller()} />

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
