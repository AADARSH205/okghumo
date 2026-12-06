import { Component, type ErrorInfo, lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { api, type DepartureAvailability, type HealthReady } from './api';
import CustomerReceptionist from './components/CustomerReceptionist';
import {
  DepartureTicker,
  DeparturesBoardSection,
  EditorialShowcaseSections,
} from './components/EditorialSections';
import HeroMapSection from './components/HeroMapSection';
import SiteFooter from './components/SiteFooter';
import SiteHeader, { type AppView } from './components/SiteHeader';
import LiveChatWidget from './components/LiveChatWidget';
import { BASE_SLOTS } from './data/okghumoEditorial';
import { useRevealObserver } from './hooks/useMotionPrimitives';

const CommandCenter = lazy(() => import('./components/CommandCenter'));
const TripPassView = lazy(() => import('./components/TripPassView'));
const GroupPassportView = lazy(() => import('./components/GroupPassportView'));

class ConsoleErrorBoundary extends Component<
  { children: ReactNode; onReset?: () => void },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected view error.' };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error captured for user-friendly recovery UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="wrap cmd-shell">
          <div className="panel space-y-3" role="alert">
            <h2 className="text-lg font-semibold">Something went wrong loading this view</h2>
            <p className="text-sm muted">{this.state.message}</p>
            <button
              type="button"
              className="btn sun sm"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                this.props.onReset?.();
              }}
            >
              Retry View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [tripPassToken, setTripPassToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('trip_pass');
  });
  const [groupPassportToken, setGroupPassportToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('group_passport');
  });
  const [view, setView] = useState<AppView>(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('trip_pass')) return 'trip-pass';
      if (sp.get('group_passport')) return 'group-passport';
    }
    return 'customer';
  });
  const [health, setHealth] = useState<HealthReady | null>(null);
  const [prefillPrompt, setPrefillPrompt] = useState<{
    text: string;
    nonce: number;
    channel?: 'chat' | 'whatsapp';
  } | null>(null);
  const [liveDepartures, setLiveDepartures] = useState<DepartureAvailability[] | null>();
  const [departuresRevision, setDeparturesRevision] = useState(0);

  useRevealObserver(view);

  useEffect(() => {
    api.health().then(setHealth).catch(() => {});
  }, []);

  useEffect(() => {
    if (view !== 'customer') return;

    let active = true;
    const refreshDepartures = async () => {
      try {
        const { slots } = await api.departures(AbortSignal.timeout(8000));
        if (active) setLiveDepartures(slots);
      } catch {
        if (active) setLiveDepartures(null);
      }
    };
    void refreshDepartures();
    const interval = window.setInterval(refreshDepartures, 30_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [view, departuresRevision]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [view]);

  const scrollToReceptionist = (switchingFromOwner: boolean) => {
    const scroll = () => {
      const el = document.querySelector('#receptionist');
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
    if (switchingFromOwner) {
      window.setTimeout(scroll, 60);
    } else {
      scroll();
    }
  };

  const handleSelectPrompt = (text: string, channel?: 'chat' | 'whatsapp') => {
    setPrefillPrompt({ text, nonce: Date.now(), channel });
    const switching = view !== 'customer';
    if (switching) setView('customer');
    scrollToReceptionist(switching);
  };

  const handleHoldClick = () => {
    const switching = view !== 'customer';
    if (switching) setView('customer');
    scrollToReceptionist(switching);
  };

  const handleHoldUpdate = () => setDeparturesRevision((revision) => revision + 1);

  const departures = BASE_SLOTS.flatMap((slot) => {
    if (!liveDepartures) return [{ ...slot, canBook: false }];
    const live = liveDepartures.find((entry) => entry.slot_id === slot.slot_id);
    if (!live) return [];
    return [{
      ...slot,
      available: live.available,
      capacity: live.capacity,
      pricePerPerson: live.price_per_person,
      canBook: live.can_fit_party,
    }];
  });
  const openSeatsCount = departures.reduce((sum, slot) => sum + (slot.canBook ? slot.available : 0), 0);
  const departureStatus = liveDepartures === undefined ? 'loading' : liveDepartures === null ? 'sample' : 'live';

  const businessNumber = health?.whatsapp?.business_number ?? null;

  return (
    <div id="top" className="wl">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <SiteHeader
        view={view}
        onSwitchView={setView}
        health={health}
        onHoldClick={handleHoldClick}
        businessNumber={businessNumber}
      />

      <main id="main-content" tabIndex={-1}>
        {view === 'customer' ? (
          <>
            <HeroMapSection
              openSeatsCount={departureStatus === 'live' ? openSeatsCount : undefined}
              onAskReceptionist={handleHoldClick}
              onOpenOwner={() => setView('owner')}
              businessNumber={businessNumber}
            />
            <DepartureTicker slots={departures} sample={departureStatus !== 'live'} />
            <DeparturesBoardSection
              slots={departures}
              status={departureStatus}
              onSelectPrompt={handleSelectPrompt}
              businessNumber={businessNumber}
            />
            <section id="receptionist" className="sec paper2">
              <div className="wrap">
                <div className="sec-head" data-reveal="">
                  <div>
                    <span className="eyebrow">24×7 Hinglish &amp; English AI Receptionist</span>
                    <h2>
                      Never miss an <em>enquiry</em>, day or night
                    </h2>
                  </div>
                  <div className="side">
                    <p>
                      OkGhumo&apos;s AI receptionist answers customer questions in English and Hinglish,
                      explains verified activity packages &amp; pricing, supports guests after business
                      hours, captures booking requirements (activity, group size, slot &amp; safety checks)
                      to convert enquiries into 15-minute seat holds, and escalates special requests to
                      human staff across Web Chat, Voice, and WhatsApp.
                    </p>
                  </div>
                </div>
                <CustomerReceptionist
                  prefillPrompt={prefillPrompt}
                  onHoldUpdate={handleHoldUpdate}
                  businessNumber={businessNumber}
                />
              </div>
            </section>
            <EditorialShowcaseSections
              onSelectPrompt={handleSelectPrompt}
              onOpenOwner={() => setView('owner')}
              businessNumber={businessNumber}
            />
          </>
        ) : view === 'group-passport' ? (
          <ConsoleErrorBoundary onReset={() => setView('customer')}>
            <Suspense
              fallback={
                <div className="wrap cmd-shell">
                  <div className="panel" role="status" aria-live="polite">
                    Loading Group Passport…
                  </div>
                </div>
              }
            >
              <GroupPassportView
                passportToken={groupPassportToken}
                onBackToHome={() => {
                  setGroupPassportToken(null);
                  if (typeof window !== 'undefined' && window.location.search.includes('group_passport')) {
                    window.history.replaceState({}, '', window.location.pathname);
                  }
                  setView('customer');
                }}
              />
            </Suspense>
          </ConsoleErrorBoundary>
        ) : view === 'trip-pass' ? (
          <ConsoleErrorBoundary onReset={() => setView('customer')}>
            <Suspense
              fallback={
                <div className="wrap cmd-shell">
                  <div className="panel" role="status" aria-live="polite">
                    Loading Trip Pass…
                  </div>
                </div>
              }
            >
              <TripPassView
                passToken={tripPassToken}
                onBackToHome={() => {
                  setTripPassToken(null);
                  if (typeof window !== 'undefined' && window.location.search.includes('trip_pass')) {
                    window.history.replaceState({}, '', window.location.pathname);
                  }
                  setView('customer');
                }}
              />
            </Suspense>
          </ConsoleErrorBoundary>
        ) : (
          <ConsoleErrorBoundary onReset={() => setView('owner')}>
            <Suspense
              fallback={
                <div className="wrap cmd-shell">
                  <div className="panel" role="status" aria-live="polite">
                    Loading Owner Console…
                  </div>
                </div>
              }
            >
              <CommandCenter />
            </Suspense>
          </ConsoleErrorBoundary>
        )}
      </main>

      <SiteFooter
        onSwitchView={setView}
        onSelectPrompt={handleSelectPrompt}
        businessNumber={businessNumber}
      />
      <LiveChatWidget
        businessNumber={businessNumber}
        openSeatsCount={departureStatus === 'live' ? openSeatsCount : undefined}
        onHoldUpdate={handleHoldUpdate}
        onSimulateInPage={(prompt) => handleSelectPrompt(prompt, 'whatsapp')}
      />
    </div>
  );
}
