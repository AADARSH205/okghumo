import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Square,
  UserCheck,
  VolumeX,
  X,
} from 'lucide-react';
import { api, API_BASE, type SupportMessageItem } from '../api';
import type { HoldUpdatePayload } from './CustomerReceptionist';
import { WA_QUICK_ACTIONS, WhatsAppIcon } from './WhatsAppFloat';
import { evaluateOfflineConcierge } from '../utils/offlineConcierge';
import { buildHoldShareMessage, buildWhatsAppUrl, formatWhatsAppDisplay } from '../utils/whatsapp';

export interface LiveChatWidgetProps {
  businessNumber?: string | null;
  openSeatsCount?: number;
  onHoldUpdate?: (update: HoldUpdatePayload) => void;
  onSimulateInPage?: (prompt: string) => void;
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

const STORAGE_CHAT_ID = 'okghumo_support_chat_id';
const STORAGE_CHAT_TOKEN = 'okghumo_support_chat_token';

const WIDGET_STARTERS = [
  'What adventures can I experience?',
  'Tell me about rafting packages.',
  'I want to book an adventure.',
  'What activities are available?',
];

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function LiveChatWidget({
  businessNumber,
  openSeatsCount = 39,
  onHoldUpdate,
  onSimulateInPage,
}: LiveChatWidgetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'chat' | 'whatsapp'>('chat');
  const displayPhone = formatWhatsAppDisplay(businessNumber);
  const [chatId, setChatId] = useState<string | null>(() => safeStorage()?.getItem(STORAGE_CHAT_ID) ?? null);
  const [chatToken, setChatToken] = useState<string | null>(() => safeStorage()?.getItem(STORAGE_CHAT_TOKEN) ?? null);
  const [messages, setMessages] = useState<SupportMessageItem[]>([
    {
      id: 'welcome_local',
      content:
        'Namaste! I am your 24×7 AI & Live Base Camp Concierge across all 9 destinations (252 experiences). Ask for prices, safety rules, 15-min seat holds, or live staff support!',
      sender_type: 'assistant',
      tools_used: [],
      read_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    },
  ]);
  const [connected, setConnected] = useState(false);
  const [onlineBackend, setOnlineBackend] = useState(false);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set(['welcome_local']));
  const pendingClientMsgIdsRef = useRef<Set<string>>(new Set());
  const messagesRef = useRef<SupportMessageItem[]>(messages);
  const endRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const fabRef = useRef<HTMLButtonElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  // Initialize or resume persistent 1-per-user support chat on mount
  useEffect(() => {
    let cancelled = false;
    api
      .initSupportChat({
        chat_id: chatId,
        chat_token: chatToken,
        customer_name: 'Website Explorer',
      })
      .then((state) => {
        if (cancelled) return;
        setOnlineBackend(true);
        setChatId(state.id);
        if (state.chat_token) {
          setChatToken(state.chat_token);
          safeStorage()?.setItem(STORAGE_CHAT_ID, state.id);
          safeStorage()?.setItem(STORAGE_CHAT_TOKEN, state.chat_token);
        }
        if (state.messages && state.messages.length > 0) {
          state.messages.forEach((m) => seenIdsRef.current.add(m.id));
          setMessages(state.messages);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setOnlineBackend(false);
          setConnected(true); // Local smart concierge ready
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to per-chat WebSocket channel for real-time AI + Admin replies
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  useEffect(() => {
    if (!onlineBackend || !chatId || !chatToken) return;

    const wsBase = API_BASE
      ? API_BASE.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;

    let ws: WebSocket | null = null;
    let disposed = false;
    let attempt = 0;
    let reconnectTimer: number | undefined;

    const connectWs = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(
          `${wsBase}/api/ws/support/${encodeURIComponent(chatId)}?token=${encodeURIComponent(chatToken)}`
        );
        wsRef.current = ws;

        ws.onopen = () => {
          attempt = 0;
          setConnected(true);
        };
        ws.onclose = () => {
          setConnected(false);
          if (!disposed && isOpenRef.current && attempt < 5) {
            const delay = Math.min(30000, 1000 * 2 ** attempt);
            attempt += 1;
            reconnectTimer = window.setTimeout(connectWs, delay);
          }
        };
        ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.type === 'new_message' && data.message?.id) {
              const incoming: SupportMessageItem = data.message;
              if (seenIdsRef.current.has(incoming.id)) return;
              if (incoming.client_msg_id && pendingClientMsgIdsRef.current.has(incoming.client_msg_id)) {
                seenIdsRef.current.add(incoming.id);
                return;
              }
              if (incoming.reply_to_client_msg_id && pendingClientMsgIdsRef.current.has(incoming.reply_to_client_msg_id)) {
                seenIdsRef.current.add(incoming.id);
                return;
              }
              seenIdsRef.current.add(incoming.id);
              setMessages((prev) => [...prev, incoming]);
            }
          } catch {
            // ignore malformed frames
          }
        };
      } catch {
        setConnected(false);
      }
    };

    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
      wsRef.current = null;
    };
  }, [onlineBackend, chatId, chatToken]);

  const hasUnread = messages.some((m) => m.sender_type !== 'user' && !m.read_at);

  // Mark admin/assistant messages read when Web Chat tab is visible
  useEffect(() => {
    if (!isOpen || activeTab !== 'chat' || !hasUnread) return;
    const nowIso = new Date().toISOString();
    setMessages((prev) =>
      prev.map((m) =>
        m.sender_type !== 'user' && !m.read_at ? { ...m, read_at: nowIso } : m
      )
    );
    if (onlineBackend && chatId && chatToken) {
      api.markSupportChatRead(chatId, chatToken).catch(() => {});
    }
  }, [isOpen, activeTab, hasUnread, onlineBackend, chatId, chatToken]);

  // Close dialog on Escape key and manage focus entry/return
  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      window.setTimeout(() => closeBtnRef.current?.focus(), 0);
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setIsOpen(false);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      fabRef.current?.focus();
    }
  }, [isOpen]);

  // Keep messagesRef synced and stop voice recognition if widget closes or unmounts
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (!isOpen && listening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setListening(false);
    }
  }, [isOpen, listening]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // ignore
      }
    };
  }, []);

  // Auto-scroll on new messages or when returning to Web Chat tab
  useEffect(() => {
    if (isOpen && activeTab === 'chat' && typeof endRef.current?.scrollIntoView === 'function') {
      endRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, activeTab]);

  const unreadCount = messages.filter(
    (m) => m.sender_type === 'admin' && !m.read_at
  ).length;

  const stopSpeaking = useCallback(() => {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
    setSpeaking(false);
  }, []);

  const speakText = useCallback(
    (text: string) => {
      try {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
        const cleanText = text
          .replace(/https?:\/\/\S+/g, '')
          .replace(/[*_`#>]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!cleanText) return;
        window.speechSynthesis.cancel();
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        const utter = new SpeechSynthesisUtterance(cleanText);
        utter.lang = 'en-IN';
        utter.rate = 1.02;
        utter.onstart = () => setSpeaking(true);
        utter.onend = () => setSpeaking(false);
        utter.onerror = () => setSpeaking(false);
        window.speechSynthesis.speak(utter);
      } catch {
        setSpeaking(false);
      }
    },
    []
  );

  const handleCancelOngoing = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    stopSpeaking();
    setSending(false);
  }, [stopSpeaking]);

  const handleSend = useCallback(
    async (overrideText?: string, viaVoice = false) => {
      const content = (overrideText ?? input).trim();
      if (!content) return;

      // Cancel any obsolete in-flight request before starting a new one
      if (abortRef.current) {
        abortRef.current.abort();
      }
      stopSpeaking();
      const controller = new AbortController();
      abortRef.current = controller;

      setSending(true);
      setVoiceStatus(null);
      const clientMsgId = `wgt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      let optimisticAdded = false;
      let userMsgId = '';
      let streamMsgId = '';

      if (onlineBackend && chatId && chatToken) {
        try {
          userMsgId = `u_${clientMsgId}`;
          streamMsgId = `s_${clientMsgId}`;
          const nowIso = new Date().toISOString();
          pendingClientMsgIdsRef.current.add(clientMsgId);
          seenIdsRef.current.add(userMsgId);
          seenIdsRef.current.add(streamMsgId);
          if (!overrideText) setInput('');
          optimisticAdded = true;

          setMessages((prev) => [
            ...prev,
            { id: userMsgId, content, sender_type: 'user', read_at: nowIso, created_at: nowIso },
            { id: streamMsgId, content: '', sender_type: 'assistant', tools_used: [], read_at: nowIso, created_at: nowIso },
          ]);

          let streamSucceeded = false;
          try {
            const resp = await fetch(`${API_BASE}/api/support_chat/${encodeURIComponent(chatId)}/messages/stream`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Chat-Token': chatToken,
              },
              body: JSON.stringify({ content, client_msg_id: clientMsgId }),
              signal: controller.signal,
            });

            if (resp.ok && resp.body) {
              const reader = resp.body.getReader();
              const decoder = new TextDecoder();
              let accumulated = '';
              let buffer = '';
              let gotDone = false;
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop() ?? '';
                for (const line of lines) {
                  if (!line.startsWith('data: ')) continue;
                  let payload: {
                    type?: string;
                    text?: string;
                    result?: {
                      reply?: string;
                      tools_used?: string[];
                      action_result?: { hold?: Record<string, unknown> };
                      user_message_id?: string;
                      assistant_message_id?: string;
                    };
                  };
                  try {
                    payload = JSON.parse(line.slice(6));
                  } catch {
                    continue;
                  }
                  if (payload.type === 'chunk' && payload.text) {
                    accumulated += payload.text;
                    setMessages((prev) =>
                      prev.map((m) => (m.id === streamMsgId ? { ...m, content: accumulated } : m))
                    );
                  } else if (payload.type === 'done' && payload.result) {
                    gotDone = true;
                    const realUserId = payload.result.user_message_id;
                    const realAsstId = payload.result.assistant_message_id;
                    if (realUserId) seenIdsRef.current.add(realUserId);
                    if (realAsstId) seenIdsRef.current.add(realAsstId);
                    const finalText = payload.result.reply || accumulated;
                    const hold = payload.result.action_result?.hold;
                    setMessages((prev) =>
                      prev.map((m) => {
                        if (m.id === userMsgId && realUserId) {
                          return { ...m, id: realUserId };
                        }
                        if (m.id === streamMsgId) {
                          return {
                            ...m,
                            id: realAsstId || m.id,
                            content: finalText,
                            tools_used: payload.result?.tools_used || [],
                            hold_info: hold || null,
                          };
                        }
                        return m;
                      })
                    );
                    if (hold && hold.slot_id && hold.seats) {
                      onHoldUpdate?.({ slotId: String(hold.slot_id), seatsDelta: Number(hold.seats) });
                    }
                    if (viaVoice && finalText) speakText(finalText);
                  }
                }
              }
              if (gotDone || accumulated.trim()) {
                streamSucceeded = true;
              }
            }
          } catch (streamErr) {
            if (streamErr instanceof DOMException && streamErr.name === 'AbortError') {
              throw streamErr;
            }
            // Fall through to non-streaming endpoint
          }

          if (streamSucceeded) {
            setSending(false);
            return;
          }

          // Fallback to non-streaming endpoint if stream endpoint unavailable or empty
          const res = await api.sendSupportChatMessage(chatId, chatToken, content, clientMsgId);
          const realUserId = res.user_message?.id;
          const realAsstId = res.assistant_message?.id;
          if (realUserId) seenIdsRef.current.add(realUserId);
          if (realAsstId) seenIdsRef.current.add(realAsstId);
          const finalReply = res.assistant_message?.content || '';
          setMessages((prev) =>
            prev
              .map((m) => {
                if (m.id === userMsgId && realUserId) {
                  return { ...m, id: realUserId };
                }
                if (m.id === streamMsgId) {
                  if (!res.assistant_message) return null;
                  return {
                    ...m,
                    id: realAsstId || m.id,
                    content: finalReply,
                    tools_used: res.assistant_message.tools_used || [],
                    hold_info: res.assistant_message.hold_info || null,
                  };
                }
                return m;
              })
              .filter((m): m is SupportMessageItem => m !== null)
          );
          if (viaVoice && finalReply) speakText(finalReply);
          setSending(false);
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            setSending(false);
            return;
          }
          // Fall through to grounded client-side concierge if backend unreachable
        }
      }

      // Grounded client-side concierge execution
      if (!overrideText) setInput('');
      const nowIso = new Date().toISOString();
      const botEval = evaluateOfflineConcierge(content, messagesRef.current);
      const botMsg: SupportMessageItem = {
        id: optimisticAdded ? streamMsgId : `b_${clientMsgId}`,
        content: botEval.reply,
        sender_type: 'assistant',
        tools_used: botEval.toolsUsed,
        hold_info: botEval.holdInfo || null,
        read_at: isOpen ? nowIso : null,
        created_at: nowIso,
      };
      if (optimisticAdded) {
        setMessages((prev) => prev.map((m) => (m.id === streamMsgId ? botMsg : m)));
      } else {
        const userMsg: SupportMessageItem = {
          id: `u_${clientMsgId}`,
          content,
          sender_type: 'user',
          read_at: nowIso,
          created_at: nowIso,
        };
        seenIdsRef.current.add(userMsg.id);
        seenIdsRef.current.add(botMsg.id);
        setMessages((prev) => [...prev, userMsg, botMsg]);
      }
      if (botEval.holdInfo) {
        onHoldUpdate?.({
          slotId: botEval.holdInfo.slot_id,
          seatsDelta: botEval.holdInfo.seats,
        });
      }
      if (viaVoice) speakText(botEval.reply);
      setSending(false);
    },
    [input, onlineBackend, chatId, chatToken, isOpen, onHoldUpdate, speakText, stopSpeaking]
  );

  const toggleVoiceListen = useCallback(() => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: (e: { error: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: (e: { error: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceStatus('Voice input is not supported in this browser. Please type your message.');
      return;
    }
    stopSpeaking();
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    recognitionRef.current = rec;
    setListening(true);
    setVoiceStatus('Listening… speak now');

    let latestTranscript = '';
    let hadError = false;
    rec.onresult = (e) => {
      const parts: string[] = [];
      for (let i = 0; i < e.results.length; i++) {
        const seg = e.results[i]?.[0]?.transcript;
        if (seg) parts.push(seg);
      }
      latestTranscript = parts.join(' ').trim();
      setInput(latestTranscript);
      setVoiceStatus(latestTranscript ? `Heard: "${latestTranscript}"` : 'Listening… speak now');
    };
    rec.onerror = (e) => {
      hadError = true;
      latestTranscript = '';
      setListening(false);
      setVoiceStatus(
        e.error === 'not-allowed'
          ? 'Microphone permission denied. Please allow mic access or type instead.'
          : 'Could not hear clearly. Please try again or type.'
      );
    };
    rec.onend = () => {
      setListening(false);
      if (!hadError && latestTranscript.trim()) {
        setVoiceStatus(null);
        handleSend(latestTranscript.trim(), true);
      }
    };
    try {
      rec.start();
    } catch {
      setListening(false);
      setVoiceStatus('Unable to start microphone.');
    }
  }, [listening, handleSend, stopSpeaking]);

  return (
    <aside className="chat-widget-dock" data-testid="live-chat-widget" aria-label="AI Concierge">
      {isOpen && (
        <div
          id="live-chat-panel"
          className="chat-widget-panel"
          role="dialog"
          aria-modal="true"
          aria-label="Live AI & Support Concierge"
          data-testid="live-chat-panel"
        >
          <header
            className="chat-widget-head"
            style={{
              flexDirection: 'column',
              alignItems: 'stretch',
              gap: '10px',
              background: activeTab === 'whatsapp' ? '#075E54' : undefined,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className="chat-widget-avatar"
                  style={activeTab === 'whatsapp' ? { background: '#25D366', color: '#0b2b1a' } : undefined}
                >
                  {activeTab === 'whatsapp' ? (
                    <WhatsAppIcon className="w-4 h-4" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                </span>
                <div>
                  <div className="font-semibold text-sm leading-tight flex items-center gap-1.5">
                    {activeTab === 'whatsapp' ? 'OkGhumo WhatsApp Desk' : 'Meet Oki'}
                  </div>
                  <div className="text-[11px] opacity-80 flex items-center gap-1.5 mt-0.5">
                    <span
                      className={`w-2 h-2 rounded-full inline-block ${
                        activeTab === 'whatsapp' || connected ? 'bg-[#4ade80]' : 'bg-[#fbbf24]'
                      }`}
                      data-testid="chat-connection-dot"
                    />
                    {activeTab === 'whatsapp'
                      ? `24×7 Hinglish & English · ${displayPhone}`
                      : onlineBackend
                      ? 'Live Socket · AI + Staff'
                      : 'Oki · Your AI Travel Companion'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  ref={closeBtnRef}
                  type="button"
                  className="wa-close"
                  aria-label="Close live chat"
                  onClick={() => setIsOpen(false)}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              className="flex items-center gap-1.5"
              role="group"
              aria-label="AI Concierge channel"
            >
              <button
                type="button"
                data-testid="concierge-tab-chat"
                aria-pressed={activeTab === 'chat'}
                onClick={() => setActiveTab('chat')}
                className="flex-1 py-1 px-2.5 rounded-full text-xs font-medium cursor-pointer transition-colors"
                style={
                  activeTab === 'chat'
                    ? { background: 'var(--sun-ink)', color: '#fff' }
                    : { background: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.9)' }
                }
              >
                Web Chat{activeTab === 'whatsapp' && unreadCount > 0 ? ` (${unreadCount})` : ''}
              </button>
              <button
                type="button"
                data-testid="concierge-tab-whatsapp"
                aria-pressed={activeTab === 'whatsapp'}
                onClick={() => setActiveTab('whatsapp')}
                className="flex-1 py-1 px-2.5 rounded-full text-xs font-medium cursor-pointer inline-flex items-center justify-center gap-1.5 transition-colors"
                style={
                  activeTab === 'whatsapp'
                    ? { background: '#25D366', color: '#0b2b1a', fontWeight: 600 }
                    : { background: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.85)' }
                }
              >
                <WhatsAppIcon className="w-3.5 h-3.5" />
                WhatsApp
              </button>
            </div>
          </header>

          {activeTab === 'whatsapp' ? (
            <div
              className="wa-card-body flex-1 overflow-y-auto flex flex-col justify-between"
              data-testid="whatsapp-drawer"
              role="region"
              aria-label="OkGhumo WhatsApp Base Camp Desk"
            >
              <div>
                <div className="wa-bubble">
                  Namaste! Tapovan river desk is online ({openSeatsCount} weekend seats open). Lock a
                  15-minute provisional hold or ask safety questions directly on WhatsApp, with zero spam calls.
                </div>

                <div className="space-y-1.5 mt-3">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.12em] muted">
                    Start Pre-Filled WhatsApp Chat
                  </div>
                  {WA_QUICK_ACTIONS.map((item) => (
                    <a
                      key={item.label}
                      href={buildWhatsAppUrl(item.prompt, businessNumber)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="wa-action"
                    >
                      <span>{item.label}</span>
                      <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    </a>
                  ))}
                </div>

                <div className="wa-meta-row">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" /> 15-min holds
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> DNC-safe alerts
                  </span>
                </div>
              </div>

              <div className="flex gap-2 mt-4 pt-2 border-t border-[var(--line)]">
                <a
                  href={buildWhatsAppUrl(
                    'Hi OkGhumo! I would like to check Saturday rafting & bungee availability in Rishikesh.',
                    businessNumber
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn wa sm flex-1"
                  data-testid="whatsapp-open-direct"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                  Open WhatsApp
                </a>
                {onSimulateInPage && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => {
                      setIsOpen(false);
                      onSimulateInPage('Hold 4 seats for Saturday 10:30 AM rafting');
                    }}
                    title="Test the live WhatsApp AI webhook right on this page"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Try Bot
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>

          <div
            className="chat-widget-messages"
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            aria-label="Conversation messages"
          >
            {messages.map((m) => {
              const isUser = m.sender_type === 'user';
              const isAdmin = m.sender_type === 'admin';
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  {!isUser && (
                    <span className="text-[10px] uppercase tracking-wider muted mb-1 px-1 flex items-center gap-1">
                      {isAdmin ? (
                        <>
                          <UserCheck className="w-3 h-3 text-[var(--sun-ink)]" /> Base Camp Staff
                        </>
                      ) : (
                        'AI Concierge'
                      )}
                    </span>
                  )}
                  <div
                    className={`chat-widget-bubble ${
                      isUser ? 'user' : isAdmin ? 'admin' : 'assistant'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">
                      {m.content.replace(/\s*\(Approved FAQ:\s*[^)]+\)\s*/gi, '').trim()}
                    </p>

                    {m.hold_info && Boolean(m.hold_info.hold_id) && (
                      <div className="mt-2 pt-2 border-t border-[var(--line)] flex items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1 font-semibold text-[var(--sun-ink)]">
                          <Clock className="w-3 h-3" /> 15m Hold Active
                        </span>
                        <a
                          href={buildWhatsAppUrl(
                            buildHoldShareMessage(m.hold_info),
                            businessNumber
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="pill ok !text-[10px]"
                        >
                          <WhatsAppIcon className="w-2.5 h-2.5" /> Keep on WhatsApp
                        </a>
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] muted mt-0.5 px-1">
                    {formatShortTime(m.created_at)}
                  </span>
                </div>
              );
            })}

            {sending && (
              <div className="text-xs muted italic px-1 flex items-center justify-between">
                <span>Checking live inventory &amp; safety rules…</span>
                <button type="button" onClick={handleCancelOngoing} className="underline text-[var(--sun-ink)]">
                  Stop
                </button>
              </div>
            )}
            {voiceStatus && (
              <div className="text-xs px-2 py-1 rounded bg-[var(--paper2)] border border-[var(--line)]">
                {voiceStatus}
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="chat-widget-chips">
            {WIDGET_STARTERS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => handleSend(prompt)}
                disabled={sending}
                className="chat-mini-chip"
              >
                {prompt}
              </button>
            ))}
          </div>

          <form
            className="chat-widget-input"
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
          >
            <button
              type="button"
              onClick={toggleVoiceListen}
              className="chat-send-btn"
              aria-label={listening ? 'Stop listening' : 'Voice input'}
              title={listening ? 'Stop listening' : 'Speak to AI Concierge'}
              data-testid="live-chat-mic"
              style={listening ? { background: 'var(--sun-ink)', color: '#fff' } : undefined}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            {speaking && (
              <button
                type="button"
                onClick={stopSpeaking}
                className="chat-send-btn"
                aria-label="Stop speaking"
                title="Stop speaking"
                data-testid="live-chat-stop-speak"
              >
                <VolumeX className="w-4 h-4" />
              </button>
            )}
            <label htmlFor="live-widget-textarea" className="sr">
              Message AI &amp; Support Concierge
            </label>
            <textarea
              id="live-widget-textarea"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={listening ? 'Listening…' : 'Ask prices, safety, or hold seats…'}
            />
            {sending ? (
              <button
                type="button"
                onClick={handleCancelOngoing}
                className="chat-send-btn"
                aria-label="Stop response"
                data-testid="live-chat-stop"
              >
                <Square className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="chat-send-btn"
                aria-label="Send message"
                data-testid="live-chat-send"
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </form>
            </>
          )}
        </div>
      )}

      <button
        ref={fabRef}
        type="button"
        className="chat-widget-fab"
        data-testid="live-chat-fab"
        aria-expanded={isOpen}
        aria-controls="live-chat-panel"
        aria-label={isOpen ? 'Close AI & Support Chat' : 'Open AI & Support Chat'}
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <span className="chat-widget-fab-icon">
          {isOpen ? <X className="w-5 h-5" /> : <MessageSquare className="w-5 h-5" />}
        </span>
        <span className="wa-fab-label">Oki</span>
        {unreadCount > 0 && !isOpen ? (
          <span className="chat-unread-badge" data-testid="live-chat-unread">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        ) : (
          <span className="wa-fab-dot" aria-hidden="true" />
        )}
      </button>
    </aside>
  );
}
