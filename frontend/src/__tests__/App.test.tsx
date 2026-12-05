import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import App from '../App';
import ImpactCalculator from '../components/ImpactCalculator';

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
            voice_bolna: { configured: false, mode: 'SIMULATED', status: 'not_configured' },
            whatsapp: { configured: false, provider: 'SIMULATED', mode: 'SIMULATED', business_number: '+918511838237' },
            llm: { gemini_configured: false, groq_configured: false, fallback: 'deterministic_orchestrator' },
            mode: 'SIMULATED',
            provider: 'SIMULATED',
            business_number: '+918511838237',
            wa_me_base: 'https://wa.me/918511838237',
            dnc_safe_channel: true,
            bolna_configured: false,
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
  it('renders Customer AI Receptionist and switches to Saturday Command Center login', async () => {
    render(<App />);
    expect(screen.getByText('OkGhumo AI Receptionist')).toBeInTheDocument();
    expect(screen.getByText('Demo Caller Simulator')).toBeInTheDocument();

    const skipLink = screen.getByRole('link', { name: /Skip to main content/i });
    expect(skipLink).toHaveAttribute('href', '#main-content');

    fireEvent.click(screen.getByText('Saturday Command Center'));
    expect(await screen.findByText('Owner Command Center Login')).toBeInTheDocument();
  });

  it('renders ImpactCalculator with exact disclaimer and live recalculation', () => {
    render(<ImpactCalculator demoEnquiriesCount={10} />);
    expect(screen.getAllByText(/Illustrative, not revenue\./i).length).toBeGreaterThan(0);
    expect(screen.getByText(/6 bookings/i)).toBeInTheDocument();
  });

  it('opens the live chat widget and answers a bungee weight question via the grounded fallback', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    render(<App />);
    fireEvent.click(screen.getByTestId('live-chat-fab'));
    expect(screen.getByTestId('live-chat-panel')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Message AI & Support Concierge/i), {
      target: { value: 'Can I book 83m bungee? My weight is 38 kg.' },
    });
    fireEvent.click(screen.getByTestId('live-chat-send'));
    expect(await screen.findByText(/BLOCKED/)).toBeInTheDocument();
  });

  it('renders single bottom-right AI Concierge with WhatsApp inside, click-to-WhatsApp links, and receptionist WhatsApp channel', () => {
    render(<App />);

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

    const waToggle = screen.getByTestId('toggle-whatsapp-channel');
    fireEvent.click(waToggle);
    expect(screen.getByText(/Live WhatsApp Webhook Simulator/i)).toBeInTheDocument();
  });

  it('supports accessible FAQ accordion and river route waypoint selection', () => {
    render(<App />);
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
});
