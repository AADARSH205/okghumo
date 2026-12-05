import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  MessageSquare,
  Send,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { api, API_BASE, type SupportMessageItem } from '../api';
import type { HoldUpdatePayload } from './CustomerReceptionist';
import { WhatsAppIcon } from './WhatsAppFloat';
import { evaluateOfflineConcierge } from '../utils/offlineConcierge';
import { buildHoldShareMessage, buildWhatsAppUrl, formatWhatsAppDisplay } from '../utils/whatsapp';

export interface LiveChatWidgetProps {
  businessNumber?: string | null;
  openSeatsCount?: number;
  onHoldUpdate?: (update: HoldUpdatePayload) => void;
  onSimulateInPage?: (prompt: string) => void;
}

const WA_QUICK_ACTIONS = [
  {
    label: 'Hold Saturday Rafting Seats',
    prompt: 'Hi OkGhumo! Please hold 4 seats for Saturday 10:30 AM 16km Shivpuri rafting.',
  },
  {
    label: '83m Bungee Weight & Slot Check',
    prompt: 'Hi OkGhumo! Can I check Saturday 11:30 AM 83m Jumpin Heights bungee eligibility and slots?',
  },
  {
    label: 'Resize Group (6 → 9 Seats)',
    prompt: 'Hi OkGhumo! Our group grew—can we resize our rafting hold from 6 to 9 seats?',
  },
  {
    label: 'Tapovan Reporting Pin & Gear FAQ',
    prompt: 'Hi OkGhumo! Please share the Tapovan reporting location pin and dry-bag details.',
  },
];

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
  '16km Rafting slots & price',
  '83m vs 117m vs 219m Bungee',
  'Jaipur Leopard Safari & Balloon',
  'Mount Abu 10,000ft Skydive',
  'Talk to human operator',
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

  const wsRef = useRef<WebSocket | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set(['welcome_local']));
  const endRef = useRef<HTMLDivElement | null>(null);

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
  useEffect(() => {
    if (!onlineBackend || !chatId || !chatToken) return;

    const wsBase = API_BASE
      ? API_BASE.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;

    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(
        `${wsBase}/api/ws/support/${encodeURIComponent(chatId)}?token=${encodeURIComponent(chatToken)}`
      );
      wsRef.current = ws;

      ws.onopen = () => setConnected(true);
      ws.onclose = () => setConnected(false);
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'new_message' && data.message?.id) {
            const incoming: SupportMessageItem = data.message;
            if (seenIdsRef.current.has(incoming.id)) return;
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

    return () => {
      if (ws) ws.close();
      wsRef.current = null;
    };
  }, [onlineBackend, chatId, chatToken]);

  // Mark admin/assistant messages read when panel opens
  useEffect(() => {
    if (!isOpen) return;
    const nowIso = new Date().toISOString();
    setMessages((prev) =>
      prev.map((m) =>
        m.sender_type !== 'user' && !m.read_at ? { ...m, read_at: nowIso } : m
      )
    );
    if (onlineBackend && chatId && chatToken) {
      api.markSupportChatRead(chatId, chatToken).catch(() => {});
    }
  }, [isOpen, onlineBackend, chatId, chatToken]);

  // Auto-scroll on new messages
  useEffect(() => {
    if (isOpen && typeof endRef.current?.scrollIntoView === 'function') {
      endRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  const unreadCount = messages.filter(
    (m) => m.sender_type === 'admin' && !m.read_at
  ).length;

  const handleSend = useCallback(
    async (overrideText?: string) => {
      const content = (overrideText ?? input).trim();
      if (!content || sending) return;

      setSending(true);
      const clientMsgId = `wgt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      if (onlineBackend && chatId && chatToken) {
        try {
          const res = await api.sendSupportChatMessage(chatId, chatToken, content, clientMsgId);
          if (!overrideText) setInput('');

          const nextMsgs: SupportMessageItem[] = [];
          if (res.user_message && !seenIdsRef.current.has(res.user_message.id)) {
            seenIdsRef.current.add(res.user_message.id);
            nextMsgs.push(res.user_message);
          }
          if (res.assistant_message && !seenIdsRef.current.has(res.assistant_message.id)) {
            seenIdsRef.current.add(res.assistant_message.id);
            nextMsgs.push(res.assistant_message);

            const hold = res.assistant_message.hold_info;
            if (hold && hold.slot_id && hold.seats) {
              onHoldUpdate?.({
                slotId: String(hold.slot_id),
                seatsDelta: Number(hold.seats),
              });
            }
          }
          if (nextMsgs.length > 0) {
            setMessages((prev) => [...prev, ...nextMsgs]);
          }
          setSending(false);
          return;
        } catch {
          // Fall through seamlessly to grounded client-side concierge if backend unreachable
        }
      }

      // Grounded client-side concierge execution
      if (!overrideText) setInput('');
      const nowIso = new Date().toISOString();
      const userMsg: SupportMessageItem = {
        id: `u_${clientMsgId}`,
        content,
        sender_type: 'user',
        read_at: nowIso,
        created_at: nowIso,
      };
      const botEval = evaluateOfflineConcierge(content);
      const botMsg: SupportMessageItem = {
        id: `b_${clientMsgId}`,
        content: botEval.reply,
        sender_type: 'assistant',
        tools_used: botEval.toolsUsed,
        hold_info: botEval.holdInfo || null,
        read_at: isOpen ? nowIso : null,
        created_at: nowIso,
      };
      seenIdsRef.current.add(userMsg.id);
      seenIdsRef.current.add(botMsg.id);
      setMessages((prev) => [...prev, userMsg, botMsg]);
      if (botEval.holdInfo) {
        onHoldUpdate?.({
          slotId: botEval.holdInfo.slot_id,
          seatsDelta: botEval.holdInfo.seats,
        });
      }
      setSending(false);
    },
    [input, sending, onlineBackend, chatId, chatToken, isOpen, onHoldUpdate]
  );

  return (
    <div className="chat-widget-dock" data-testid="live-chat-widget">
      {isOpen && (
        <div
          className="chat-widget-panel"
          role="dialog"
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
                    {activeTab === 'whatsapp' ? 'OkGhumo WhatsApp Desk' : 'AI & Live Concierge'}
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
                      : 'Instant AI · 9 Cities'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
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
                    ? { background: 'var(--sun)', color: '#fff' }
                    : { background: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.85)' }
                }
              >
                Web Chat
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
                  15-minute provisional hold or ask safety questions directly on WhatsApp—zero spam calls.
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

          <div className="chat-widget-messages">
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
                    <p className="whitespace-pre-wrap">{m.content}</p>

                    {m.tools_used && m.tools_used.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {m.tools_used.map((t) => (
                          <span key={t} className="pill ok !text-[10px] !py-0.5 !px-2">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            {t}
                          </span>
                        ))}
                      </div>
                    )}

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
              <div className="text-xs muted italic px-1">Checking live inventory &amp; safety rules…</div>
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
              placeholder="Ask prices, safety, or hold seats…"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="chat-send-btn"
              aria-label="Send message"
              data-testid="live-chat-send"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
            </>
          )}
        </div>
      )}

      <button
        type="button"
        className="chat-widget-fab"
        data-testid="live-chat-fab"
        aria-expanded={isOpen}
        aria-label={isOpen ? 'Close AI & Support Chat' : 'Open AI & Support Chat'}
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <span className="chat-widget-fab-icon">
          {isOpen ? <X className="w-5 h-5" /> : <MessageSquare className="w-5 h-5" />}
        </span>
        <span className="wa-fab-label">AI Concierge</span>
        {unreadCount > 0 && !isOpen ? (
          <span className="chat-unread-badge" data-testid="live-chat-unread">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        ) : (
          <span className="wa-fab-dot" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
