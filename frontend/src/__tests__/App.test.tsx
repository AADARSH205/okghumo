import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import App from '../App';
import ImpactCalculator from '../components/ImpactCalculator';
import CustomerReceptionist from '../components/CustomerReceptionist';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ready',
            backend: { status: 'ok', mode: 'SIMULATED' },
            database: { status: 'ok', replica_set: true },
            voice_livekit: { configured: false, mode: 'SIMULATED', status: 'not_configured' },
            whatsapp: { configured: false, provider: 'SIMULATED', mode: 'SIMULATED', business_number: '+918511838237' },
            llm: { gemini_configured: false, groq_configured: false, fallback: 'deterministic_orchestrator' },
            mode: 'SIMULATED',
            provider: 'SIMULATED',
            business_number: '+918511838237',
            wa_me_base: 'https://wa.me/918511838237',
            dnc_safe_channel: true,
            livekit_configured: false,
            consent_prompts: {
              hinglish: 'Consent prompt hinglish',
              english: 'Consent prompt english',
            },
            recorded_fallback_available: true,
          }),
      })
    )
  );
});

describe('OkGhumo Frontend', () => {
  it('renders LiveKit + Gemini Live voice controls and handles unconfigured room gracefully', async () => {
    render(<CustomerReceptionist />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('checkbox', {
      name: /I agree to voice recording/i,
    }));
    const btn = screen.getByTestId('livekit-voice-btn');
    expect(btn).toBeEnabled();
    expect(btn).toHaveTextContent(/Start LiveKit \+ Gemini Live/i);
    expect(screen.getByRole('button', { name: /Start Browser Voice Orb/i })).toBeEnabled();
  });

  it('renders Customer AI Receptionist and switches to Owner Console login', async () => {
    render(<App />);
    await act(async () => {});
    expect(screen.getByText('OkGhumo AI Receptionist')).toBeInTheDocument();
    expect(screen.getByText(/1\. Choose Guest & Channel/i)).toBeInTheDocument();

    const skipLink = screen.getByRole('link', { name: /Skip to main content/i });
    expect(skipLink).toHaveAttribute('href', '#main-content');

    fireEvent.click(screen.getByTestId('nav-owner'));
    expect(await screen.findByText('Owner Console Login')).toBeInTheDocument();
  });

  it('shows authoritative seat counts and disables closed departures', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/departures')) {
        return Response.json({ slots: [
          { slot_id: 'SLOT_RAFT_0900', available: 8, capacity: 12, price_per_person: 1200, can_fit_party: true },
          { slot_id: 'SLOT_RAFT_1030', available: 4, capacity: 12, price_per_person: 1000, can_fit_party: false },
        ] });
      }
      return Response.json({}, { status: 503 });
    }));
    const { container } = render(<App />);
    const board = within(container.querySelector('#departures') as HTMLElement);

    expect(await board.findByText('8 of 12 open')).toBeInTheDocument();
    expect(board.getByText('₹1,200')).toBeInTheDocument();
    expect(board.getAllByRole('button', { name: 'Hold seats' })[1]).toBeDisabled();
    expect(board.getByText('Closed')).toBeInTheDocument();
  });

  it('labels the sample schedule when live availability is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const { container } = render(<App />);
    const board = within(container.querySelector('#departures') as HTMLElement);

    expect(await board.findByText(/Showing sample availability/i)).toBeInTheDocument();
    expect(board.queryByText(/Connecting to Rishikesh dispatch/i)).not.toBeInTheDocument();
    expect(board.getAllByRole('button', { name: 'Ask about seats' }).length).toBeGreaterThan(0);
  });

  it('offers WhatsApp for dispatch updates without collecting a subscription', async () => {
    render(<App />);
    await act(async () => {});
    const footer = within(screen.getByTestId('site-footer'));
    expect(footer.getByRole('link', { name: /Ask on WhatsApp/i }))
      .toHaveAttribute('href', expect.stringContaining('https://wa.me/'));
    expect(footer.queryByRole('textbox', { name: /dispatch alerts/i })).not.toBeInTheDocument();
  });

  it('renders ImpactCalculator with exact disclaimer and live recalculation', () => {
    render(<ImpactCalculator demoEnquiriesCount={10} />);
    expect(screen.getAllByText(/Illustrative, not revenue\./i).length).toBeGreaterThan(0);
    expect(screen.getByText(/6 bookings/i)).toBeInTheDocument();
  });

  it('opens the live chat widget and answers a bungee weight question via the grounded fallback', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    render(<App />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId('live-chat-fab'));
    expect(screen.getByTestId('live-chat-panel')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Message AI & Support Concierge/i), {
      target: { value: 'Can I book 83m bungee? My weight is 38 kg.' },
    });
    fireEvent.click(screen.getByTestId('live-chat-send'));
    expect(await screen.findByText(/BLOCKED/)).toBeInTheDocument();
  });

  it('renders single bottom-right AI Concierge with WhatsApp inside, click-to-WhatsApp links, and receptionist WhatsApp channel', async () => {
    render(<App />);
    await act(async () => {});

    // Only one floating chatbot widget exists (no separate WhatsApp floating widget)
    expect(screen.getByTestId('live-chat-widget')).toHaveClass('chat-widget-dock');
    expect(screen.queryByTestId('whatsapp-dock')).not.toBeInTheDocument();
    expect(screen.queryByTestId('whatsapp-fab')).not.toBeInTheDocument();

    // Open the single AI Concierge and switch to WhatsApp inside it
    const fab = screen.getByTestId('live-chat-fab');
    expect(fab).toHaveAttribute('aria-expanded', 'false');
    expect(fab).toHaveAttribute('aria-controls', 'live-chat-panel');
    fireEvent.click(fab);
    const panel = screen.getByTestId('live-chat-panel');
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(fab).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('log', { name: /Conversation messages/i })).toBeInTheDocument();

    const waTab = screen.getByTestId('concierge-tab-whatsapp');
    fireEvent.click(waTab);
    expect(waTab).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('whatsapp-drawer')).toBeInTheDocument();
    const directLink = screen.getByTestId('whatsapp-open-direct');
    expect(directLink).toHaveAttribute('href', expect.stringContaining('https://wa.me/918511838237'));

    // Switching back to Web Chat restores the chat composer inside the same AI Concierge
    const chatTab = screen.getByTestId('concierge-tab-chat');
    fireEvent.click(chatTab);
    expect(chatTab).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/Message AI & Support Concierge/i)).toBeInTheDocument();

    // Pressing Escape closes the AI Concierge dialog
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('live-chat-panel')).not.toBeInTheDocument();

    // Re-open, switch to WhatsApp tab, and click "Try Bot" to simulate in-page WhatsApp webhook
    fireEvent.click(fab);
    fireEvent.click(screen.getByTestId('concierge-tab-whatsapp'));
    fireEvent.click(screen.getByRole('button', { name: /Try Bot/i }));
    expect(screen.queryByTestId('live-chat-panel')).not.toBeInTheDocument();
    expect(screen.getByText(/Live WhatsApp Webhook Simulator/i)).toBeInTheDocument();

    expect(screen.getByTestId('hero-whatsapp')).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/918511838237')
    );
    expect(screen.getByTestId('footer-whatsapp')).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/918511838237')
    );

    expect(screen.queryByTestId('toggle-whatsapp-channel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Web Chat$/i })).toBeInTheDocument();
  });

  it('supports accessible FAQ accordion and river route waypoint selection', async () => {
    render(<App />);
    await act(async () => {});
    const firstFaq = screen.getByRole('button', {
      name: /Which destinations and exact prices are available on the platform\?/i,
    });
    expect(firstFaq).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(firstFaq);
    expect(firstFaq).toHaveAttribute('aria-expanded', 'false');

    const stop2 = screen.getByRole('button', { name: /Shivpuri Put-In & 117m Bungee Hub/i });
    expect(stop2).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(stop2);
    expect(stop2).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps closed mobile drawer unfocusable and supports dialog semantics when opened', async () => {
    render(<App />);
    await act(async () => {});

    const mobileDrawer = screen.getByTestId('mobile-menu');
    expect(mobileDrawer).toHaveAttribute('aria-hidden', 'true');
    const focusableWhenClosed = Array.from(
      mobileDrawer.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')
    ).filter((el) => el.tabIndex !== -1);
    expect(focusableWhenClosed).toHaveLength(0);

    fireEvent.click(screen.getByTestId('menu-open'));
    expect(mobileDrawer).toHaveAttribute('aria-hidden', 'false');
    expect(mobileDrawer).toHaveAttribute('role', 'dialog');
    expect(mobileDrawer).toHaveAttribute('aria-modal', 'true');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(mobileDrawer).toHaveAttribute('aria-hidden', 'true');
  });

  it('falls back cleanly without duplicate user messages or empty bubbles when stream fails', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/support_chat/init')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              id: 'chat_1',
              chat_token: 'tok_1',
              customer_name: 'Website Explorer',
              status: 'open',
              messages: [],
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }),
        });
      }
      if (url.includes('/messages')) {
        return Promise.reject(new Error('stream unavailable'));
      }
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ready',
            backend: { status: 'ok', mode: 'SIMULATED' },
            database: { status: 'ok', replica_set: true },
            whatsapp: { configured: false, provider: 'SIMULATED', mode: 'SIMULATED', business_number: '+918511838237' },
            consent_prompts: { hinglish: 'hi', english: 'en' },
          }),
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    await act(async () => {});

    fireEvent.click(screen.getByTestId('live-chat-fab'));
    const textarea = screen.getByLabelText(/Message AI & Support Concierge/i);
    fireEvent.change(textarea, {
      target: { value: 'Can I book 83m bungee? My weight is 38 kg.' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('live-chat-send'));
    });

    const userMatches = screen.getAllByText('Can I book 83m bungee? My weight is 38 kg.');
    expect(userMatches).toHaveLength(1);
    expect(screen.getByText(/BLOCKED/)).toBeInTheDocument();
  });

  it('drives hero route drawing and postcard reveals strictly from scroll progress', async () => {
    const { container } = render(<App />);
    await act(async () => {});

    const hero = container.querySelector('.hero') as HTMLElement;
    const routePath = container.querySelector('.route-path') as SVGPathElement;
    expect(hero).toBeInTheDocument();
    expect(routePath).toBeInTheDocument();

    // At initial scroll=0, drawProgress is 0.06 -> strokeDashoffset = 0.94, postcards hidden
    expect(Number(routePath.getAttribute('stroke-dashoffset'))).toBeCloseTo(0.94, 2);
    expect(container.querySelectorAll('.postcard.is-revealed')).toHaveLength(0);

    // Simulate scrolling 85% through the sticky hero track
    hero.getBoundingClientRect = () =>
      ({
        top: -850,
        height: 2000,
        bottom: 1150,
        left: 0,
        right: 1200,
        width: 1200,
        x: 0,
        y: -850,
        toJSON: () => {},
      }) as DOMRect;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 });

    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    await act(async () => {
      fireEvent.scroll(window);
    });
    rafSpy.mockRestore();

    expect(Number(routePath.getAttribute('stroke-dashoffset'))).toBeLessThan(0.2);
    expect(container.querySelectorAll('.postcard.is-revealed').length).toBeGreaterThanOrEqual(4);
  });
});
