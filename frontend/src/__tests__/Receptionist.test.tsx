import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import App from '../App';
import CustomerReceptionist from '../components/CustomerReceptionist';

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

function defaultReadinessMock(url: string): Response | null {
  if (url.includes('/api/health/ready')) {
    return makeJsonResponse({
      status: 'ready',
      backend: { status: 'ok', mode: 'SIMULATED' },
      database: { status: 'ok', replica_set: true },
      voice_livekit: { configured: false, mode: 'SIMULATED', status: 'not_configured' },
      whatsapp: { configured: false, provider: 'SIMULATED', mode: 'SIMULATED', business_number: '+918511838237' },
      llm: { gemini_configured: false, groq_configured: false, fallback: 'deterministic_orchestrator' },
    });
  }
  if (url.includes('/api/voice/readiness')) {
    return makeJsonResponse({
      mode: 'SIMULATED',
      livekit_configured: false,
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

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('24x7 Hinglish & English Receptionist QA', () => {
  it('renders #receptionist product positioning copy with 24x7 English/Hinglish and all 6 benefits', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const res = defaultReadinessMock(String(input));
        return Promise.resolve(res ?? makeJsonResponse({}));
      })
    );

    const { container } = render(<App />);
    await act(async () => {});

    const sec = container.querySelector('#receptionist');
    expect(sec).toBeInTheDocument();
    const text = sec?.textContent || '';
    expect(text).toMatch(/24×7 Hinglish & English AI Receptionist/i);
    expect(text).toMatch(/Never miss an enquiry/i);
    expect(text).toMatch(/answers customer questions in English and Hinglish/i);
    expect(text).toMatch(/explains verified activity packages & pricing/i);
    expect(text).toMatch(/supports guests after business hours/i);
    expect(text).toMatch(/captures booking requirements/i);
    expect(text).toMatch(/convert enquiries into 15-minute seat holds/i);
    expect(text).toMatch(/escalates special requests to human staff/i);
  });

  it('unpacks evt.result during SSE streaming, renders tools_used, activeHold banner, and Send Hold to WhatsApp CTA', async () => {
    const onHoldUpdate = vi.fn();
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return Promise.resolve(ready);
      if (url.endsWith('/api/conversations')) {
        return Promise.resolve(
          makeJsonResponse({
            session_id: 'SES_SSE_1',
            session_token: 'tok_sse_1',
            lead_id: 'LEAD_SSE_1',
            customer_name: 'Rohit Verma',
          })
        );
      }
      if (url.endsWith('/api/conversations/SES_SSE_1/messages/stream')) {
        return Promise.resolve(
          makeSseResponse([
            'data: {"type":"chunk","text":"Maine aapke liye "}\n\n',
            'data: {"type":"chunk","text":"4 seats hold kar di hain."}\n\n',
            `data: ${JSON.stringify({
              type: 'done',
              result: {
                session_id: 'SES_SSE_1',
                lead_id: 'LEAD_SSE_1',
                reply: 'Maine aapke liye 4 seats hold kar di hain (Temporary Hold HOLD_SSE_99).',
                tools_used: ['validate_and_hold'],
                action_result: {
                  hold: {
                    hold_id: 'HOLD_SSE_99',
                    hold_created: true,
                    seats: 4,
                    slot_id: 'SLOT_RAFT_1030',
                    slot_label: 'Sat 10:30 AM · 16km Rafting',
                    total_price: 4000,
                  },
                },
                claim_recorded: null,
              },
            })}\n\n`,
          ])
        );
      }
      return Promise.resolve(makeJsonResponse({}));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist onHoldUpdate={onHoldUpdate} businessNumber="+918511838237" />);
    await act(async () => {});

    const input = screen.getByLabelText(/Message the OkGhumo AI Receptionist/i);
    fireEvent.change(input, {
      target: { value: '4 logon ke liye Saturday 10:30 AM rafting hold kar do' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });

    expect(
      await screen.findByText(/Maine aapke liye 4 seats hold kar di hain\./i)
    ).toBeInTheDocument();
    expect(screen.queryByText('validate_and_hold')).not.toBeInTheDocument();
    expect(document.querySelector('[data-tools="validate_and_hold"]')).toBeInTheDocument();
    expect(screen.getByText(/Temporary Hold: HOLD_SSE_99 \(4 seats, Not Confirmed\)/i)).toBeInTheDocument();

    const waCta = screen.getByTestId('send-hold-whatsapp');
    expect(waCta).toHaveTextContent('Send Hold to WhatsApp');
    expect(waCta).toHaveAttribute('href', expect.stringContaining('https://wa.me/918511838237'));
    expect(waCta).toHaveAttribute('href', expect.stringContaining('HOLD_SSE_99'));
    expect(onHoldUpdate).toHaveBeenCalledWith({ slotId: 'SLOT_RAFT_1030', seatsDelta: 4 });
  });

  it('flushes trailing SSE buffer when final done chunk lacks a trailing newline', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return Promise.resolve(ready);
      if (url.endsWith('/api/conversations')) {
        return Promise.resolve(
          makeJsonResponse({
            session_id: 'SES_BUF_1',
            session_token: 'tok_buf_1',
            lead_id: 'LEAD_BUF_1',
            customer_name: 'Rohit Verma',
          })
        );
      }
      if (url.endsWith('/api/conversations/SES_BUF_1/messages/stream')) {
        // Note: NO trailing '\n' on final chunk
        return Promise.resolve(
          makeSseResponse([
            'data: {"type":"chunk","text":"16 KM Rafting costs INR 1,000."}\n\n',
            `data: ${JSON.stringify({
              type: 'done',
              result: {
                session_id: 'SES_BUF_1',
                lead_id: 'LEAD_BUF_1',
                reply: '16 KM Rafting costs INR 1,000.',
                tools_used: ['availability'],
                action_result: {},
                claim_recorded: null,
              },
            })}`,
          ])
        );
      }
      return Promise.resolve(makeJsonResponse({}));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    const input = screen.getByLabelText(/Message the OkGhumo AI Receptionist/i);
    fireEvent.change(input, { target: { value: 'Rafting price?' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });

    expect(await screen.findByText('16 KM Rafting costs INR 1,000.')).toBeInTheDocument();
    expect(screen.queryByText('availability')).not.toBeInTheDocument();
    expect(document.querySelector('[data-tools="availability"]')).toBeInTheDocument();
  });

  it('handles mid-stream SSE error frame cleanly without duplicate or orphaned assistant bubbles', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return Promise.resolve(ready);
      if (url.endsWith('/api/conversations')) {
        return Promise.resolve(
          makeJsonResponse({
            session_id: 'SES_ERR_1',
            session_token: 'tok_err_1',
            lead_id: 'LEAD_ERR_1',
            customer_name: 'Rohit Verma',
          })
        );
      }
      if (url.endsWith('/api/conversations/SES_ERR_1/messages/stream')) {
        return Promise.resolve(
          makeSseResponse([
            'data: {"type":"chunk","text":"Partial streamed reply..."}\n\n',
            'data: {"type":"error","status":429,"detail":"Too many messages in a short time. Wait a moment."}\n\n',
          ])
        );
      }
      return Promise.resolve(makeJsonResponse({}));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    const input = screen.getByLabelText(/Message the OkGhumo AI Receptionist/i);
    fireEvent.change(input, { target: { value: 'Prices?' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Too many messages in a short time/i);
    expect(screen.queryByText(/Partial streamed reply/i)).not.toBeInTheDocument();
  });

  it('resets session, token, activeHold, and messages when switching synthetic caller', async () => {
    const createdCallers: Array<{ phone: string; name: string }> = [];
    let sessionCounter = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return Promise.resolve(ready);
      if (url.endsWith('/api/conversations')) {
        sessionCounter += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        createdCallers.push({ phone: body.phone, name: body.name });
        return Promise.resolve(
          makeJsonResponse({
            session_id: `SES_C_${sessionCounter}`,
            session_token: `tok_c_${sessionCounter}`,
            lead_id: `LEAD_C_${sessionCounter}`,
            customer_name: body.name,
          })
        );
      }
      if (url.endsWith('/api/conversations/SES_C_1/messages/stream')) {
        return Promise.resolve(
          makeSseResponse([
            `data: ${JSON.stringify({
              type: 'done',
              result: {
                session_id: 'SES_C_1',
                lead_id: 'LEAD_C_1',
                reply: 'Hold placed for Rohit.',
                tools_used: ['validate_and_hold'],
                action_result: {
                  hold: {
                    hold_id: 'HOLD_CALLER_1',
                    hold_created: true,
                    seats: 4,
                    slot_id: 'SLOT_RAFT_1030',
                    slot_label: 'Sat 10:30 AM',
                    total_price: 4000,
                  },
                },
                claim_recorded: null,
              },
            })}\n\n`,
          ])
        );
      }
      if (url.endsWith('/api/conversations/SES_C_2/messages/stream')) {
        return Promise.resolve(
          makeSseResponse([
            `data: ${JSON.stringify({
              type: 'done',
              result: {
                session_id: 'SES_C_2',
                lead_id: 'LEAD_C_2',
                reply: 'Status check for Priya.',
                tools_used: ['booking_status'],
                action_result: {},
                claim_recorded: null,
              },
            })}\n\n`,
          ])
        );
      }
      return Promise.resolve(makeJsonResponse({}));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    // Turn with Caller 0 (Rohit Verma)
    const input = screen.getByLabelText(/Message the OkGhumo AI Receptionist/i);
    fireEvent.change(input, { target: { value: 'Hold 4 seats' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });
    expect(await screen.findByText(/Active Session: SES_C_1/i)).toBeInTheDocument();
    expect(screen.getByText(/Temporary Hold: HOLD_CALLER_1/i)).toBeInTheDocument();

    // Switch caller to Caller 1 (Priya Nair)
    fireEvent.change(screen.getByLabelText('Synthetic Caller'), { target: { value: '1' } });
    expect(screen.queryByText(/Active Session: SES_C_1/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Temporary Hold: HOLD_CALLER_1/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Hold placed for Rohit.')).not.toBeInTheDocument();
    expect(screen.getByText(/Select a caller or type a message to begin/i)).toBeInTheDocument();

    // Send message as Caller 1 -> must create a brand-new session for Priya Nair
    fireEvent.change(screen.getByLabelText(/Message the OkGhumo AI Receptionist/i), {
      target: { value: 'What is my booking status?' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });
    expect(await screen.findByText('Status check for Priya.')).toBeInTheDocument();
    expect(screen.getByText(/Active Session: SES_C_2/i)).toBeInTheDocument();
    expect(createdCallers).toEqual([
      { phone: '+919800000103', name: 'Rohit Verma' },
      { phone: '+919800000102', name: 'Priya Nair' },
    ]);
  });

  it('prevents duplicate submissions via both in-flight guard and 1.5s deduplication window', async () => {
    let resolveStream!: (res: Response) => void;
    let streamCalls = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return Promise.resolve(ready);
      if (url.endsWith('/api/conversations')) {
        return Promise.resolve(
          makeJsonResponse({
            session_id: 'SES_DEDUP',
            session_token: 'tok_dedup',
            lead_id: 'LEAD_DEDUP',
            customer_name: 'Rohit Verma',
          })
        );
      }
      if (url.endsWith('/messages/stream')) {
        streamCalls += 1;
        if (streamCalls === 1) {
          return new Promise<Response>((resolve) => {
            resolveStream = resolve;
          });
        }
        return Promise.resolve(
          makeSseResponse([
            `data: ${JSON.stringify({
              type: 'done',
              result: {
                session_id: 'SES_DEDUP',
                lead_id: 'LEAD_DEDUP',
                reply: 'Second turn allowed after window.',
                tools_used: [],
                action_result: {},
              },
            })}\n\n`,
          ])
        );
      }
      return Promise.resolve(makeJsonResponse({}));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    const promptBtn = screen.getByRole('button', {
      name: 'River rafting ka price aur timing kya hai?',
    });

    // 1st click -> starts in-flight stream
    fireEvent.click(promptBtn);
    await waitFor(() => expect(streamCalls).toBe(1));

    // Rapid 2nd click while still in-flight -> blocked by inFlightRef/loading
    fireEvent.click(promptBtn);
    expect(streamCalls).toBe(1);

    // Resolve 1st stream
    await act(async () => {
      resolveStream(
        makeSseResponse([
          `data: ${JSON.stringify({
            type: 'done',
            result: {
              session_id: 'SES_DEDUP',
              lead_id: 'LEAD_DEDUP',
              reply: 'River rafting is INR 1,000.',
              tools_used: ['availability'],
              action_result: {},
            },
          })}\n\n`,
        ])
      );
    });
    expect(await screen.findByText('River rafting is INR 1,000.')).toBeInTheDocument();

    // Immediate duplicate click within 1.5s -> blocked by lastSubmitRef
    fireEvent.click(promptBtn);
    expect(streamCalls).toBe(1);
    expect(
      screen.getAllByText('River rafting ka price aur timing kya hai?', { selector: 'p' })
    ).toHaveLength(1);
  });

  it('handles 500/network failures with transparent error banner and grounded Hinglish/English offline fallback without fabricating HOLD_* IDs', async () => {
    const onHoldUpdate = vi.fn();
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return Promise.resolve(ready);
      if (url.endsWith('/api/conversations')) {
        return Promise.resolve(
          makeJsonResponse({
            session_id: 'SES_OFF',
            session_token: 'tok_off',
            lead_id: 'LEAD_OFF',
            customer_name: 'Rohit Verma',
          })
        );
      }
      if (url.endsWith('/messages/stream')) {
        return Promise.resolve(makeJsonResponse({ detail: 'Internal Server Error' }, 500));
      }
      return Promise.reject(new Error('network down'));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist onHoldUpdate={onHoldUpdate} />);
    await act(async () => {});

    // Hinglish hold request while backend returns 500 -> NO fake HOLD_* ID!
    const input = screen.getByLabelText(/Message the OkGhumo AI Receptionist/i);
    fireEvent.change(input, {
      target: { value: '4 logon ke liye Saturday 10:30 AM rafting hold kar do' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Live backend desk is temporarily unavailable/i);
    expect(screen.getByText(/Abhi live booking server unavailable hai/i)).toBeInTheDocument();
    expect(screen.getByText(/1,000 per person/i)).toBeInTheDocument();
    expect(screen.queryByText(/HOLD_/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Temporary Hold:/i)).not.toBeInTheDocument();
    expect(onHoldUpdate).not.toHaveBeenCalled();

    // English safety check while backend fails -> grounded English BLOCKED output
    fireEvent.change(screen.getByLabelText(/Message the OkGhumo AI Receptionist/i), {
      target: { value: 'My weight is 38 kg, can I do 83m bungee?' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });
    expect(await screen.findByText(/Safety Screening \(BLOCKED\)|BLOCKED/i)).toBeInTheDocument();
  });

  it('handles 401/403 by clearing stale session/token and handles 429 rate-limit without inventing an assistant message', async () => {
    let convCalls = 0;
    let streamCalls = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return Promise.resolve(ready);
      if (url.endsWith('/api/conversations')) {
        convCalls += 1;
        return Promise.resolve(
          makeJsonResponse({
            session_id: `SES_AUTH_${convCalls}`,
            session_token: `tok_auth_${convCalls}`,
            lead_id: `LEAD_AUTH_${convCalls}`,
            customer_name: 'Rohit Verma',
          })
        );
      }
      if (url.includes('/messages/stream')) {
        streamCalls += 1;
        if (streamCalls === 1) {
          return Promise.resolve(makeJsonResponse({ detail: 'Invalid session token' }, 401));
        }
        if (streamCalls === 2) {
          return Promise.resolve(
            makeJsonResponse({ detail: 'Too many messages in a short time. Please wait.' }, 429)
          );
        }
      }
      return Promise.resolve(makeJsonResponse({}));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    // First send gets 401 -> clears stale session & shows retry notice without fallback bubble
    fireEvent.change(screen.getByLabelText(/Message the OkGhumo AI Receptionist/i), {
      target: { value: 'Hello, check rafting prices' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });

    const alert401 = await screen.findByRole('alert');
    expect(alert401).toHaveTextContent(/Session reset/i);
    expect(screen.getByText(/Select a caller or type a message to begin/i)).toBeInTheDocument();
    expect(screen.queryByText(/252 verified experiences/i)).not.toBeInTheDocument();

    // Second send creates a new session (convCalls === 2) and receives 429 -> displays rate limit error without assistant reply
    fireEvent.change(screen.getByLabelText(/Message the OkGhumo AI Receptionist/i), {
      target: { value: 'Check bungee weight limit' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Send/i }));
    });

    const alert429 = await screen.findByRole('alert');
    expect(alert429).toHaveTextContent(/Too many messages in a short time/i);
    expect(convCalls).toBe(2);
    expect(screen.queryByText(/Safety Screening/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/252 verified experiences/i)).not.toBeInTheDocument();
  });

  it('renders standalone quick prompts without broken stateful hold-resize prompt and works on first click', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const ready = defaultReadinessMock(url);
      if (ready) return Promise.resolve(ready);
      if (url.endsWith('/api/conversations')) {
        return Promise.resolve(
          makeJsonResponse({
            session_id: 'SES_QP_1',
            session_token: 'tok_qp_1',
            lead_id: 'LEAD_QP_1',
            customer_name: 'Rohit Verma',
          })
        );
      }
      if (url.endsWith('/api/conversations/SES_QP_1/messages/stream')) {
        return Promise.resolve(
          makeSseResponse([
            `data: ${JSON.stringify({
              type: 'done',
              result: {
                session_id: 'SES_QP_1',
                lead_id: 'LEAD_QP_1',
                reply: '16 KM River Rafting INR 1,000 per person hai, 09:00 AM aur 10:30 AM slots open hain.',
                tools_used: ['availability'],
                action_result: {},
              },
            })}\n\n`,
          ])
        );
      }
      return Promise.resolve(makeJsonResponse({}));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<CustomerReceptionist />);
    await act(async () => {});

    expect(screen.queryByRole('button', { name: /Resize my hold to 9 people/i })).not.toBeInTheDocument();
    const standalonePrompts = [
      'River rafting ka price aur timing kya hai?',
      '4 logon ke liye Saturday 10:30 AM rafting hold kar do',
      'My weight is 38 kg, can I do 83m bungee?',
      'Please connect me with human staff for a 12-person corporate trip',
    ];
    for (const label of standalonePrompts) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'River rafting ka price aur timing kya hai?' }));
    });

    expect(
      await screen.findByText(/16 KM River Rafting INR 1,000 per person hai/i)
    ).toBeInTheDocument();
    expect(screen.queryByText('availability')).not.toBeInTheDocument();
    expect(document.querySelector('[data-tools="availability"]')).toBeInTheDocument();
  });
});
