import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  MessageSquare,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  UserCheck,
  VolumeX,
  X,
} from 'lucide-react';
import { api, API_BASE, ApiError, type SupportMessageItem } from '../api';
import type { HoldUpdatePayload } from './CustomerReceptionist';
import { WA_QUICK_ACTIONS, WhatsAppIcon } from './WhatsAppFloat';
import { evaluateOfflineConcierge } from '../utils/offlineConcierge';
import { buildHoldShareMessage, buildWhatsAppUrl, formatWhatsAppDisplay } from '../utils/whatsapp';
import {
  createSpeechPlaybackController,
  queryMicPermission,
  registerPageLifecycleCleanup,
  sanitizeSpeechText,
  startMicCaptureSession,
  type MicCaptureSession,
} from '../utils/voiceAudio';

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
const MAX_WS_RECONNECT_ATTEMPTS = 5;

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

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export default function LiveChatWidget({
  businessNumber,
  openSeatsCount,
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
  const [recordingMode, setRecordingMode] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [widgetError, setWidgetError] = useState<string | null>(null);
  const [lastFailedText, setLastFailedText] = useState<string | null>(null);
  const [ttsAvailable, setTtsAvailable] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const wsRetryCountRef = useRef(0);
  const wsReconnectTimerRef = useRef<number | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set(['welcome_local']));
  const pendingClientMsgIdsRef = useRef<Set<string>>(new Set());
  const messagesRef = useRef<SupportMessageItem[]>(messages);
  const endRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<{ stop: () => void; abort?: () => void } | null>(null);
  const micCaptureRef = useRef<MicCaptureSession | null>(null);
  const micAbortRef = useRef<AbortController | null>(null);
  const speechControllerRef = useRef(createSpeechPlaybackController());
  const ttsAbortRef = useRef<AbortController | null>(null);
  const speakEpochRef = useRef(0);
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

    api.voiceReadiness()
      .then((r) => {
        if (!cancelled) setTtsAvailable(Boolean(r.tts_available));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to per-chat WebSocket channel with exponential-backoff reconnect
  useEffect(() => {
    if (!onlineBackend || !chatId || !chatToken || typeof WebSocket === 'undefined') return;

    let disposed = false;
    let currentWs: WebSocket | null = null;

    const wsBase = API_BASE
      ? API_BASE.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;

    const clearReconnectTimer = () => {
      if (wsReconnectTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(wsReconnectTimerRef.current);
        wsReconnectTimerRef.current = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      try {
        const ws = new WebSocket(
          `${wsBase}/api/ws/support/${encodeURIComponent(chatId)}`,
          ['okghumo-chat', chatToken],
        );
        currentWs = ws;
        wsRef.current = ws;

        ws.onopen = () => {
          if (disposed) {
            ws.close();
            return;
          }
          wsRetryCountRef.current = 0;
          setConnected(true);
        };

        ws.onclose = () => {
          setConnected(false);
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          if (!disposed && wsRetryCountRef.current < MAX_WS_RECONNECT_ATTEMPTS) {
            const delayMs = Math.min(16000, 1000 * Math.pow(2, wsRetryCountRef.current));
            wsRetryCountRef.current += 1;
            clearReconnectTimer();
            wsReconnectTimerRef.current = window.setTimeout(() => {
              wsReconnectTimerRef.current = null;
              connect();
            }, delayMs);
          }
        };

        ws.onerror = () => {
          setConnected(false);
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
              if (
                incoming.reply_to_client_msg_id &&
                pendingClientMsgIdsRef.current.has(incoming.reply_to_client_msg_id)
              ) {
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

    connect();

    return () => {
      disposed = true;
      clearReconnectTimer();
      wsRetryCountRef.current = 0;
      if (currentWs) {
        currentWs.onclose = null;
        currentWs.onerror = null;
        currentWs.onmessage = null;
        currentWs.onopen = null;
        currentWs.close();
      }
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
        m.sender_type !== 'user' && !m.read_at ? { ...m, read_at: nowIso } : m,
      ),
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

  // Keep messagesRef synced
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const stopSpeaking = useCallback(() => {
    speakEpochRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    speechControllerRef.current.cancel();
    setSpeaking(false);
  }, []);

  const stopVoiceCapture = useCallback(() => {
    if (micAbortRef.current) {
      micAbortRef.current.abort();
      micAbortRef.current = null;
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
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
    setRecordingMode(false);
    setListening(false);
    setVoiceLevel(0);
  }, []);

  useEffect(() => {
    if (!isOpen && listening) {
      stopVoiceCapture();
    }
  }, [isOpen, listening, stopVoiceCapture]);

  // Page visibility / unload / unmount cleanup
  useEffect(() => {
    const cleanup = () => {
      stopVoiceCapture();
      stopSpeaking();
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
    const unregister = registerPageLifecycleCleanup(cleanup);
    return () => {
      unregister();
      cleanup();
    };
  }, [stopVoiceCapture, stopSpeaking]);

  // Auto-scroll on new messages or when returning to Web Chat tab
  useEffect(() => {
    if (isOpen && activeTab === 'chat' && typeof endRef.current?.scrollIntoView === 'function') {
      endRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, activeTab]);

  const unreadCount = messages.filter(
    (m) => m.sender_type === 'admin' && !m.read_at,
  ).length;

  const speakText = useCallback(
    async (text: string) => {
      const cleanText = sanitizeSpeechText(text);
      if (!cleanText) return;
      stopSpeaking();
      const mySpeakEpoch = speakEpochRef.current;

      let serverAudioBlob: Blob | null = null;
      if (ttsAvailable) {
        const ttsAbort = new AbortController();
        ttsAbortRef.current = ttsAbort;
        try {
          const ttsRes = await api.synthesizeVoiceTts(cleanText, 'hinglish', 1.02, ttsAbort.signal);
          if (speakEpochRef.current !== mySpeakEpoch) return;
          serverAudioBlob = ttsRes.audioBlob;
        } catch (err) {
          if (isAbortError(err) || speakEpochRef.current !== mySpeakEpoch) return;
        } finally {
          if (ttsAbortRef.current === ttsAbort) {
            ttsAbortRef.current = null;
          }
        }
      }

      if (speakEpochRef.current !== mySpeakEpoch) return;
      await speechControllerRef.current.speak(cleanText, {
        lang: 'hinglish',
        speed: 1.02,
        serverAudioBlob,
        onStart: () => {
          if (speakEpochRef.current === mySpeakEpoch) setSpeaking(true);
        },
        onEnd: () => {
          if (speakEpochRef.current === mySpeakEpoch) setSpeaking(false);
        },
        onError: () => {
          if (speakEpochRef.current === mySpeakEpoch) setSpeaking(false);
        },
      });
    },
    [stopSpeaking, ttsAvailable],
  );

  const handleCancelOngoing = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    stopVoiceCapture();
    stopSpeaking();
    setSending(false);
  }, [stopSpeaking, stopVoiceCapture]);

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
      setWidgetError(null);
      setLastFailedText(null);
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

            if (resp.status === 429 || resp.status === 401 || resp.status === 403) {
              const errData = await resp.json().catch(() => ({}));
              throw new ApiError(
                (errData as { detail?: string; message?: string }).detail ||
                  (errData as { detail?: string; message?: string }).message ||
                  `Request failed (${resp.status})`,
                resp.status,
              );
            }

            if (resp.ok && resp.body) {
              const reader = resp.body.getReader();
              const decoder = new TextDecoder();
              let accumulated = '';
              let buffer = '';
              let gotDone = false;
              while (true) {
                if (controller.signal.aborted) {
                  await reader.cancel().catch(() => {});
                  throw new DOMException('Aborted', 'AbortError');
                }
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
                    status?: number;
                    detail?: string;
                    result?: {
                      reply?: string;
                      spoken_reply?: string;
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
                  if (payload.type === 'error') {
                    throw new ApiError(payload.detail || 'Stream error', payload.status ?? 500);
                  }
                  if (payload.type === 'chunk' && payload.text) {
                    accumulated += payload.text;
                    setMessages((prev) =>
                      prev.map((m) => (m.id === streamMsgId ? { ...m, content: accumulated } : m)),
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
                      }),
                    );
                    if (hold && hold.slot_id && hold.seats) {
                      onHoldUpdate?.({ slotId: String(hold.slot_id), seatsDelta: Number(hold.seats) });
                    }
                    if (viaVoice && finalText) {
                      void speakText(payload.result.spoken_reply || finalText);
                    }
                  }
                }
              }
              if (gotDone || accumulated.trim()) {
                streamSucceeded = true;
              }
            }
          } catch (streamErr) {
            if (isAbortError(streamErr)) {
              throw streamErr;
            }
            if (
              streamErr instanceof ApiError &&
              (streamErr.status === 429 || streamErr.status === 401 || streamErr.status === 403)
            ) {
              throw streamErr;
            }
            // Fall through to non-streaming endpoint
          }

          if (streamSucceeded) {
            setSending(false);
            return;
          }

          // Fallback to non-streaming endpoint if stream endpoint unavailable or empty
          const res = await api.sendSupportChatMessage(
            chatId,
            chatToken,
            content,
            clientMsgId,
            controller.signal,
          );
          const realUserId = res.user_message?.id;
          const realAsstId = res.assistant_message?.id;
          if (realUserId) seenIdsRef.current.add(realUserId);
          if (realAsstId) seenIdsRef.current.add(realAsstId);
          const finalReply = res.assistant_message?.content || '';
          const fallbackHold = res.assistant_message?.hold_info;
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
                    hold_info: fallbackHold || null,
                  };
                }
                return m;
              })
              .filter((m): m is SupportMessageItem => m !== null),
          );
          if (fallbackHold && fallbackHold.slot_id && fallbackHold.seats) {
            onHoldUpdate?.({
              slotId: String(fallbackHold.slot_id),
              seatsDelta: Number(fallbackHold.seats),
            });
          }
          if (viaVoice && finalReply) void speakText(finalReply);
          setSending(false);
          return;
        } catch (err) {
          if (isAbortError(err) || controller.signal.aborted) {
            setMessages((prev) => prev.filter((m) => m.id !== streamMsgId || m.content.trim().length > 0));
            setSending(false);
            return;
          }
          const status = err instanceof ApiError ? err.status : undefined;
          if (status === 429 || status === 401 || status === 403) {
            setMessages((prev) => prev.filter((m) => m.id !== streamMsgId));
            setLastFailedText(content);
            if (status === 429) {
              setWidgetError(
                err instanceof Error && err.message
                  ? err.message
                  : 'Too many messages in a short time. Please wait a few seconds and retry.',
              );
            } else {
              safeStorage()?.removeItem(STORAGE_CHAT_ID);
              safeStorage()?.removeItem(STORAGE_CHAT_TOKEN);
              setChatId(null);
              setChatToken(null);
              setOnlineBackend(false);
              setWidgetError('Session expired or unauthorized. Please send your message again.');
            }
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
      if (viaVoice) void speakText(botEval.reply);
      setSending(false);
    },
    [input, onlineBackend, chatId, chatToken, isOpen, onHoldUpdate, speakText, stopSpeaking],
  );

  const startRecorderFallback = useCallback(async () => {
    stopVoiceCapture();
    const abort = new AbortController();
    micAbortRef.current = abort;
    setRecordingMode(true);
    setListening(true);
    setVoiceStatus('Recording… tap the mic button again when done.');

    try {
      const session = await startMicCaptureSession({
        enableRecorder: true,
        onLevel: setVoiceLevel,
        onTrackEnded: () => {
          setRecordingMode(false);
          setListening(false);
          setVoiceLevel(0);
          micCaptureRef.current = null;
          setVoiceStatus('Microphone disconnected. Reconnect and tap mic to retry.');
        },
        signal: abort.signal,
      });
      if (abort.signal.aborted) {
        session.cancel();
        return;
      }
      micCaptureRef.current = session;
    } catch (err) {
      if (isAbortError(err)) return;
      setRecordingMode(false);
      setListening(false);
      setVoiceLevel(0);
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setVoiceStatus('Microphone permission denied. Please allow mic access or type instead.');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setVoiceStatus('No microphone found. Check your audio input or type below.');
      } else {
        setVoiceStatus('Voice input is not supported in this browser. Please type your message.');
      }
    } finally {
      if (micAbortRef.current === abort) {
        micAbortRef.current = null;
      }
    }
  }, [stopVoiceCapture]);

  const stopAndSubmitRecorder = useCallback(async () => {
    const session = micCaptureRef.current;
    micCaptureRef.current = null;
    setRecordingMode(false);
    setListening(false);
    setVoiceLevel(0);

    if (!session) {
      setVoiceStatus('No speech detected — tap to retry');
      return;
    }

    const result = await session.stop();
    if (result.tooShort || !result.blob) {
      setVoiceStatus('No speech detected — tap to retry');
      return;
    }

    setVoiceStatus('Transcribing voice…');
    try {
      const stt = await api.transcribeVoiceAudio(result.blob, 'hinglish');
      if (stt.empty_speech || !stt.transcript.trim()) {
        setVoiceStatus('No speech detected — tap to retry');
        return;
      }
      setVoiceStatus(null);
      await handleSend(stt.transcript.trim(), true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Speech recognition unavailable.';
      setVoiceStatus(`${msg} Please try again or type.`);
    }
  }, [handleSend]);

  const toggleVoiceListen = useCallback(async () => {
    if (listening) {
      if (recordingMode) {
        await stopAndSubmitRecorder();
        return;
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        setListening(false);
        return;
      }
      stopVoiceCapture();
      return;
    }

    stopSpeaking();

    const perm = await queryMicPermission();
    if (perm === 'denied') {
      setVoiceStatus('Microphone permission denied. Allow mic access in browser settings or type instead.');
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
        abort?: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: (e: { error: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
        abort?: () => void;
      };
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined') {
        await startRecorderFallback();
      } else {
        setVoiceStatus('Voice input is not supported in this browser. Please type your message.');
      }
      return;
    }

    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    recognitionRef.current = rec;
    setListening(true);
    setVoiceStatus('Listening… speak now');

    let latestTranscript = '';
    let hadError = false;
    let switchedToRecorder = false;

    rec.onresult = (e) => {
      const parts: string[] = [];
      for (let i = 0; i < e.results.length; i += 1) {
        const seg = e.results[i]?.[0]?.transcript?.trim();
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
      if (
        (e.error === 'network' || e.error === 'service-not-allowed') &&
        typeof navigator !== 'undefined' &&
        typeof navigator.mediaDevices?.getUserMedia === 'function' &&
        typeof MediaRecorder !== 'undefined'
      ) {
        switchedToRecorder = true;
        recognitionRef.current = null;
        void startRecorderFallback();
        return;
      }
      setVoiceStatus(
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'Microphone permission denied. Please allow mic access or type instead.'
          : e.error === 'audio-capture'
          ? 'No microphone found. Check your mic input or type instead.'
          : 'Could not hear clearly. Please try again or type.',
      );
    };
    rec.onend = () => {
      if (switchedToRecorder) return;
      if (recognitionRef.current === rec) {
        recognitionRef.current = null;
      }
      setListening(false);
      if (!hadError && latestTranscript.trim()) {
        setVoiceStatus(null);
        void handleSend(latestTranscript.trim(), true);
      }
    };
    try {
      rec.start();
    } catch {
      setListening(false);
      setVoiceStatus('Unable to start microphone.');
    }
  }, [
    listening,
    recordingMode,
    stopAndSubmitRecorder,
    stopVoiceCapture,
    stopSpeaking,
    startRecorderFallback,
    handleSend,
  ]);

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
                  Namaste! {openSeatsCount === undefined ? 'Ask the Tapovan river desk about weekend seats.' : `${openSeatsCount} weekend seats open.`} Request a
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
                    businessNumber,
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
                                businessNumber,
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

                {widgetError && (
                  <div
                    role="alert"
                    className="note err flex items-center justify-between gap-2 text-xs !py-1.5 !px-2.5"
                  >
                    <span className="flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{widgetError}</span>
                    </span>
                    {lastFailedText && !sending && (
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

                {(voiceStatus || listening || speaking) && (
                  <div
                    aria-live="polite"
                    className="text-xs px-2.5 py-1.5 rounded-lg bg-[var(--paper-2)] border border-[var(--line)] flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      {listening && (
                        <span
                          className="inline-block w-2 h-2 rounded-full bg-[var(--sun)]"
                          style={{ transform: `scale(${1 + voiceLevel * 0.6})` }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate">
                        {voiceStatus || (speaking ? 'Speaking reply…' : 'Listening…')}
                      </span>
                    </span>
                    {(listening || speaking) && (
                      <button
                        type="button"
                        onClick={() => {
                          stopVoiceCapture();
                          stopSpeaking();
                          setVoiceStatus(null);
                        }}
                        className="text-[11px] font-semibold underline text-[var(--sun-ink)] shrink-0"
                      >
                        Stop
                      </button>
                    )}
                  </div>
                )}
                <div ref={endRef} />
              </div>

              <div className="chat-widget-chips">
                {WIDGET_STARTERS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleSend(prompt)}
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
                  void handleSend();
                }}
              >
                <button
                  type="button"
                  onClick={() => void toggleVoiceListen()}
                  className="chat-send-btn"
                  aria-pressed={listening}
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
                      void handleSend();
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
