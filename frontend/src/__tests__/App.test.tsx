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
            llm: { gemini_configured: false, groq_configured: false, fallback: 'deterministic_orchestrator' },
            mode: 'SIMULATED',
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
  it('renders Customer AI Receptionist and switches to Saturday Command Center login', () => {
    render(<App />);
    expect(screen.getByText('OkGhumo AI Receptionist')).toBeInTheDocument();
    expect(screen.getByText('Demo Caller Simulator')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Saturday Command Center'));
    expect(screen.getByText('Owner Command Center Login')).toBeInTheDocument();
  });

  it('renders ImpactCalculator with exact disclaimer and live recalculation', () => {
    render(<ImpactCalculator demoEnquiriesCount={10} />);
    expect(screen.getAllByText(/Illustrative, not revenue\./i).length).toBeGreaterThan(0);
    expect(screen.getByText(/6 bookings/i)).toBeInTheDocument();
  });
});
