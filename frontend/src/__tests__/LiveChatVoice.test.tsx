import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import LiveChatWidget from '../components/LiveChatWidget';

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

function installSpeechMocks() {
  const spoken: string[] = [];
  const cancel = vi.fn();
  class MockUtterance {
    text: string;
    lang = 'en-IN';
    rate = 1;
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
      resume: vi.fn(),
      speak: vi.fn((u: MockUtterance) => {
        spoken.push(u.text);
        u.onstart?.();
        u.onend?.();
      }),
    },
  });
  return { spoken, cancel };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});

describe('LiveChatWidget voice, reconnect, fallback & interruption', () => {
  it('captures voice, speaks sanitized reply, aborts on Stop, and cleans up on visibilitychange', async () => {
    const tts = installSpeechMocks();

    let recInstance: {
      onresult: (e: unknown) => void;
      onerror: (e: { error: string }) => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    } | null = null;
    const stopRec = vi.fn();
    class MockSpeechRecognition {
      lang = 'en-IN';
      interimResults = true;
      onresult = () => {};
      onerror = () => {};
      onend = () => {};
      start = vi.fn();
      stop = stopRec;
      abort = stopRec;
      constructor() {
        recInstance = this;
      }
    }
    vi.stubGlobal('SpeechRecognition', MockSpeechRecognition);

    let streamTurn = 0;
    let slowSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/support_chat') && init?.method === 'POST') {
        return makeJsonResponse({
          id: 'CHAT_V1',
          chat_token: 'ctok_v1',
          messages: [
            {
              id: 'm0',
              content: 'Namaste!',
              sender_type: 'assistant',
              tools_used: [],
              read_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            },
          ],
        });
      }
      if (url.includes('/messages/stream')) {
        streamTurn += 1;
        if (streamTurn === 1) {
          return makeSseResponse([
            `data: ${JSON.stringify({ type: 'chunk', text: '**16 KM Rafting** costs INR 1,000!' })}\n\n`,
            `data: ${JSON.stringify({
              type: 'done',
              result: {
                reply: '**16 KM Rafting** costs INR 1,000! https://okghumo.in',
                tools_used: ['knowledge_base'],
                action_result: {},
                user_message_id: 'u1',
                assistant_message_id: 'a1',
              },
            })}\n\n`,
          ]);
        }
        // Second turn hangs so Stop button can abort it
        slowSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          slowSignal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      }
      return makeJsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveChatWidget />);
    await act(async () => {});

    fireEvent.click(screen.getByTestId('live-chat-fab'));
    expect(screen.getByTestId('live-chat-panel')).toBeInTheDocument();

    // 1. Voice input triggers SSE reply & sanitized TTS playback
    await act(async () => {
      fireEvent.click(screen.getByTestId('live-chat-mic'));
    });
    expect(recInstance).not.toBeNull();
    await act(async () => {
      recInstance!.onresult({
        results: [Object.assign([{ transcript: 'Rafting price?' }], { isFinal: true })],
      });
      recInstance!.onend();
    });

    await waitFor(() => expect(tts.spoken.length).toBeGreaterThanOrEqual(1));
    expect(tts.spoken[0]).not.toContain('**');
    expect(tts.spoken[0]).not.toContain('https://');

    // 2. Start a second slow request and press Stop -> aborts fetch & cancels speechSynthesis
    fireEvent.change(screen.getByLabelText(/Message AI & Support Concierge/i), {
      target: { value: 'Check bungee slots' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('live-chat-send'));
    });
    expect(slowSignal).toBeDefined();
    expect(slowSignal?.aborted).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByTestId('live-chat-stop'));
    });
    expect(slowSignal?.aborted).toBe(true);
    expect(tts.cancel).toHaveBeenCalled();

    // 3. Start listening again then hide tab -> stops recognition & cancels TTS
    await act(async () => {
      fireEvent.click(screen.getByTestId('live-chat-mic'));
    });
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(stopRec).toHaveBeenCalled();
  });

  it('reconnects WebSocket on close with backoff, invokes onHoldUpdate on non-stream fallback, and surfaces 429/401 errors', async () => {
    vi.useFakeTimers();

    const wsInstances: Array<{
      url: string;
      protocols?: string[];
      readyState: number;
      onopen: (() => void) | null;
      onclose: ((evt?: unknown) => void) | null;
      onmessage: ((e: { data: string }) => void) | null;
      close: () => void;
    }> = [];

    class MockWebSocket {
      static OPEN = 1;
      static CLOSED = 3;
      url: string;
      protocols?: string[];
      readyState = 1;
      onopen: (() => void) | null = null;
      onclose: ((evt?: unknown) => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      close = vi.fn(() => {
        this.readyState = 3;
      });
      send = vi.fn();
      constructor(url: string, protocols?: string[]) {
        this.url = url;
        this.protocols = protocols;
        wsInstances.push(this);
      }
    }
    vi.stubGlobal('WebSocket', MockWebSocket);

    const onHoldUpdate = vi.fn();
    let msgMode: 'hold_fallback' | 'rate_limit' | 'unauthorized' = 'hold_fallback';

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/support_chat') && init?.method === 'POST') {
        return makeJsonResponse({
          id: 'CHAT_WS_1',
          chat_token: 'ctok_ws_1',
          messages: [
            {
              id: 'm0',
              content: 'Namaste!',
              sender_type: 'assistant',
              tools_used: [],
              read_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            },
          ],
        });
      }
      if (url.includes('/messages/stream')) {
        if (msgMode === 'rate_limit') {
          return makeJsonResponse({ detail: 'Too many requests' }, 429);
        }
        if (msgMode === 'unauthorized') {
          return makeJsonResponse({ detail: 'Invalid chat token' }, 401);
        }
        // Force fallback to non-streaming POST /messages
        return makeJsonResponse({ detail: 'Stream unavailable' }, 502);
      }
      if (url.endsWith('/api/support_chat/CHAT_WS_1/messages')) {
        return makeJsonResponse({
          user_message: {
            id: 'u_fb',
            content: 'Hold 4 seats',
            sender_type: 'user',
            read_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
          assistant_message: {
            id: 'a_fb',
            content: '4 seats held on SLOT_RAFT_1030.',
            sender_type: 'assistant',
            tools_used: ['validate_and_hold'],
            hold_info: { hold_id: 'HOLD_FB_1', slot_id: 'SLOT_RAFT_1030', seats: 4 },
            read_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
          action_result: {
            hold: { hold_id: 'HOLD_FB_1', slot_id: 'SLOT_RAFT_1030', seats: 4, hold_created: true },
          },
        });
      }
      return makeJsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LiveChatWidget onHoldUpdate={onHoldUpdate} />);
    await act(async () => {});

    expect(wsInstances.length).toBe(1);
    expect(wsInstances[0].url).toMatch(/\/api\/ws\/support\/CHAT_WS_1$/);
    expect(wsInstances[0].protocols).toEqual(['okghumo-chat', 'ctok_ws_1']);
    await act(async () => {
      wsInstances[0].onopen?.();
    });

    // Simulate unexpected WS close -> exponential backoff schedules reconnect
    await act(async () => {
      wsInstances[0].onclose?.({ code: 1006 });
    });
    await act(async () => {
      vi.advanceTimersByTime(3500);
    });
    expect(wsInstances.length).toBeGreaterThanOrEqual(2);

    // Open panel and test non-stream fallback invokes onHoldUpdate
    fireEvent.click(screen.getByTestId('live-chat-fab'));
    fireEvent.change(screen.getByLabelText(/Message AI & Support Concierge/i), {
      target: { value: 'Hold 4 seats for rafting' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('live-chat-send'));
    });
    expect(onHoldUpdate).toHaveBeenCalledWith({ slotId: 'SLOT_RAFT_1030', seatsDelta: 4 });

    // 429 rate-limit error surfaced transparently (not swallowed into offline concierge)
    msgMode = 'rate_limit';
    fireEvent.change(screen.getByLabelText(/Message AI & Support Concierge/i), {
      target: { value: 'Another question' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('live-chat-send'));
    });
    expect(screen.getByText(/Too many|rate|wait/i)).toBeInTheDocument();

    // 401 unauthorized error surfaced transparently
    msgMode = 'unauthorized';
    fireEvent.change(screen.getByLabelText(/Message AI & Support Concierge/i), {
      target: { value: 'Session check' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('live-chat-send'));
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/session|expired|refresh|unauthorized/i);
  });
});
