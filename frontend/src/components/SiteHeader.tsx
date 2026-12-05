import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { HealthReady } from '../api';
import { LogoMark } from './TopographySvg';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildWhatsAppUrl, formatWhatsAppDisplay } from '../utils/whatsapp';

export type AppView = 'customer' | 'owner';

export interface SiteHeaderProps {
  view: AppView;
  onSwitchView: (next: AppView) => void;
  health: HealthReady | null;
  onHoldClick: () => void;
  businessNumber?: string | null;
}

interface MegaExpeditionCard {
  id: string;
  title: string;
  meta: string;
  image: string;
  target: string;
}

const MEGA_EXPEDITIONS: Record<'Rishikesh' | 'Himalayas', MegaExpeditionCard[]> = {
  Rishikesh: [
    {
      id: 'shivpuri-16km',
      title: '16km Shivpuri',
      meta: '5 Sat/Sun slots · ₹1,500',
      image: '/media/rafting-shivpuri.svg',
      target: '#departures',
    },
    {
      id: 'bungee-83m',
      title: '83m Bungee',
      meta: 'Mohanchatti · ₹3,700',
      image: '/media/bungee-rishikesh.svg',
      target: '#departures',
    },
    {
      id: 'giant-swing',
      title: 'Giant Swing',
      meta: '40–110 kg · ₹3,500',
      image: '/media/giant-swing.svg',
      target: '#expeditions',
    },
    {
      id: 'riverside-camp',
      title: 'Cliff & Camp',
      meta: 'Bonfire nights · ₹1,200',
      image: '/media/riverside-camp.svg',
      target: '#expeditions',
    },
    {
      id: 'tapovan-ghats',
      title: 'Tapovan Base',
      meta: 'Laxman Jhula · 6:30 AM',
      image: '/media/tapovan-ghats.svg',
      target: '#route',
    },
    {
      id: 'river-route',
      title: 'River Route',
      meta: '6 rapid waypoints',
      image: '/media/planner-map.svg',
      target: '#route',
    },
  ],
  Himalayas: [
    {
      id: 'kaudiyala-grade4',
      title: 'Kaudiyala 28km',
      meta: 'Grade IV · ₹2,400',
      image: '/media/rafting-shivpuri.svg',
      target: '#route',
    },
    {
      id: 'devprayag-sangam',
      title: 'Devprayag',
      meta: 'Confluence run · ₹2,900',
      image: '/media/tapovan-ghats.svg',
      target: '#expeditions',
    },
    {
      id: 'mohanchatti-gorge',
      title: 'Mohanchatti',
      meta: 'Canyon leap · ₹3,700',
      image: '/media/bungee-rishikesh.svg',
      target: '#expeditions',
    },
    {
      id: 'byasi-sandbank',
      title: 'Byasi Bank',
      meta: 'Overnight camp · ₹1,800',
      image: '/media/riverside-camp.svg',
      target: '#styles',
    },
    {
      id: 'high-ridge-swing',
      title: 'Gorge Swing',
      meta: 'Dual arc · ₹3,500',
      image: '/media/giant-swing.svg',
      target: '#styles',
    },
    {
      id: 'ganga-corridor',
      title: 'Corridor Map',
      meta: 'Oct–Jun season',
      image: '/media/planner-map.svg',
      target: '#calendar',
    },
  ],
};

const NAV_ANCHORS = [
  { id: 'nav-departures', href: '#departures', label: 'Live Slots', count: '7' },
  { id: 'nav-receptionist', href: '#receptionist', label: 'AI Receptionist', count: '24×7' },
  { id: 'nav-route', href: '#route', label: 'River Route', count: '6 stops' },
  { id: 'nav-styles', href: '#styles', label: 'Trip Styles', count: '6' },
  { id: 'nav-faq', href: '#faq', label: 'Safety & FAQ', count: 'Rules' },
];

export default function SiteHeader({
  view,
  onSwitchView,
  health,
  onHoldClick,
  businessNumber,
}: SiteHeaderProps) {
  const [compact, setCompact] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [megaOpen, setMegaOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [region, setRegion] = useState<'Rishikesh' | 'Himalayas'>('Rishikesh');

  const lastScrollY = useRef(0);
  const closeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setCompact(y > 30);
      if (y > 500 && y > lastScrollY.current + 4) {
        setHidden(true);
      } else if (y < lastScrollY.current - 4 || y < 500) {
        setHidden(false);
      }
      lastScrollY.current = y;
    };

    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setHidden(false);
    setMegaOpen(false);
    setMobileOpen(false);
  }, [view]);

  useEffect(() => {
    document.documentElement.dataset.hdr =
      !hidden || megaOpen || mobileOpen ? 'shown' : 'hidden';
  }, [hidden, megaOpen, mobileOpen]);

  useEffect(() => {
    document.documentElement.style.overflow = mobileOpen ? 'hidden' : '';
    return () => {
      document.documentElement.style.overflow = '';
    };
  }, [mobileOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMegaOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      if (closeTimer.current !== undefined) {
        window.clearTimeout(closeTimer.current);
      }
    };
  }, []);

  const openMega = () => {
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current);
    }
    setMegaOpen(true);
  };

  const scheduleMegaClose = () => {
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current);
    }
    closeTimer.current = window.setTimeout(() => setMegaOpen(false), 180);
  };

  const navigateToSection = (targetId: string, event?: MouseEvent) => {
    event?.preventDefault();
    setMegaOpen(false);
    setMobileOpen(false);

    const scrollTarget = () => {
      const el = document.querySelector(targetId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };

    if (view !== 'customer') {
      onSwitchView('customer');
      window.setTimeout(scrollTarget, 60);
    } else {
      scrollTarget();
    }
  };

  const handleLogoClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    setMegaOpen(false);
    setMobileOpen(false);
    if (view !== 'customer') {
      onSwitchView('customer');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cards = MEGA_EXPEDITIONS[region];

  return (
    <>
      <header
        data-testid="site-header"
        className={`hdr${compact || megaOpen || view === 'owner' ? ' compact' : ''}${
          hidden && !megaOpen && !mobileOpen ? ' hide' : ''
        }`}
        onMouseLeave={scheduleMegaClose}
      >
        <div className="wrap hdr-in">
          <a
            href="#top"
            className="logo"
            data-testid="logo"
            aria-label="OkGhumo home"
            onClick={handleLogoClick}
          >
            <LogoMark size={30} />
            <span>
              Ok<span className="serif">Ghumo</span>
            </span>
          </a>

          <nav className="nav" aria-label="Main">
            <button
              type="button"
              data-testid="mega-open"
              aria-expanded={megaOpen}
              aria-controls="mega"
              onMouseEnter={openMega}
              onClick={() => setMegaOpen((prev) => !prev)}
            >
              Expeditions
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path
                  d="M1 3l4 4 4-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              </svg>
            </button>

            {NAV_ANCHORS.map((item) => (
              <a
                key={item.id}
                href={item.href}
                data-testid={item.id}
                onMouseEnter={scheduleMegaClose}
                onClick={(event) => navigateToSection(item.href, event)}
              >
                {item.label}
              </a>
            ))}

            <button
              type="button"
              data-testid="nav-owner"
              className={view === 'owner' ? 'on' : ''}
              onMouseEnter={scheduleMegaClose}
              onClick={() => {
                setMegaOpen(false);
                onSwitchView('owner');
              }}
            >
              Saturday Command Center
            </button>
          </nav>

          <div className="hdr-cta">
            {health && (
              <span
                className={`hidden xl:inline-flex pill ${
                  health.status === 'ready' ? 'ok' : 'low'
                }`}
                title="Live backend & database readiness"
              >
                <span className="dot pulse" aria-hidden="true" />
                DB: {health.database.status} · {health.backend.mode}
              </span>
            )}

            <a
              href={buildWhatsAppUrl(
                'Hi OkGhumo! Please help me check live Saturday river rafting or bungee slots.',
                businessNumber
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="icon-btn wa-row-btn"
              data-testid="nav-whatsapp"
              aria-label="Chat on WhatsApp"
              title="Chat with OkGhumo on WhatsApp"
            >
              <WhatsAppIcon className="w-4 h-4" />
            </a>

            <button
              type="button"
              className="icon-btn"
              data-testid="nav-account"
              aria-label="Open owner console"
              onClick={() => onSwitchView(view === 'owner' ? 'customer' : 'owner')}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
              </svg>
            </button>

            <button
              type="button"
              className="btn sun sm"
              data-testid="nav-book"
              onClick={() => {
                setMegaOpen(false);
                onHoldClick();
              }}
            >
              Hold a seat <span className="arrow" aria-hidden="true">→</span>
            </button>

            <button
              type="button"
              className="icon-btn burger"
              data-testid="menu-open"
              aria-label="Open menu"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <path d="M4 8h16M4 16h16" />
              </svg>
            </button>
          </div>
        </div>

        <div
          id="mega"
          className={`mega${megaOpen ? ' open' : ''}`}
          data-testid="mega-menu"
          aria-hidden={!megaOpen}
          onMouseEnter={openMega}
          onMouseLeave={scheduleMegaClose}
        >
          <div className="wrap mega-grid">
            <div className="mega-side">
              <span className="eyebrow">Expeditions</span>
              <h3>
                Where to <em className="h-em">next?</em>
              </h3>
              <div className="mega-tabs">
                {(['Rishikesh', 'Himalayas'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={`chip${region === tab ? ' on' : ''}`}
                    aria-pressed={region === tab}
                    data-testid={`mega-tab-${tab.toLowerCase()}`}
                    tabIndex={megaOpen ? 0 : -1}
                    onClick={() => setRegion(tab)}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <a
                href="#departures"
                className="link-u"
                data-testid="mega-all"
                tabIndex={megaOpen ? 0 : -1}
                onClick={(event) => navigateToSection('#departures', event)}
              >
                All 7 Saturday &amp; Sunday slots →
              </a>
            </div>

            <div className="mega-cards">
              {cards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  className="mega-card"
                  data-testid="mega-dest"
                  tabIndex={megaOpen ? 0 : -1}
                  onClick={(event) => navigateToSection(card.target, event)}
                >
                  <img src={card.image} alt={card.title} loading="lazy" />
                  <span className="cap">
                    <strong>{card.title}</strong>
                    <small>{card.meta}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <div
        className={`mnav${mobileOpen ? ' open' : ''}`}
        data-testid="mobile-menu"
        aria-hidden={!mobileOpen}
      >
        <div className="mnav-top">
          <a href="#top" className="logo" onClick={handleLogoClick}>
            <LogoMark size={30} />
            <span>
              Ok<span className="serif">Ghumo</span>
            </span>
          </a>
          <button
            type="button"
            className="icon-btn"
            data-testid="menu-close"
            aria-label="Close menu"
            onClick={() => setMobileOpen(false)}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M5 5l14 14M19 5L5 19" />
            </svg>
          </button>
        </div>

        <nav className="mnav-links" aria-label="Mobile navigation">
          {NAV_ANCHORS.map((item) => (
            <a
              key={item.id}
              href={item.href}
              data-testid={`m-${item.id}`}
              tabIndex={mobileOpen ? 0 : -1}
              onClick={(event) => navigateToSection(item.href, event)}
            >
              {item.label} <small>{item.count}</small>
            </a>
          ))}
          <a
            href={buildWhatsAppUrl(
              'Hi OkGhumo Base Camp! Checking live Saturday rafting & bungee availability.',
              businessNumber
            )}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="m-nav-whatsapp"
            tabIndex={mobileOpen ? 0 : -1}
            onClick={() => setMobileOpen(false)}
          >
            WhatsApp Desk <small>24×7 AI</small>
          </a>
          <button
            type="button"
            data-testid="m-nav-owner"
            tabIndex={mobileOpen ? 0 : -1}
            onClick={() => {
              setMobileOpen(false);
              onSwitchView('owner');
            }}
          >
            Owner Console <small>Protected</small>
          </button>
        </nav>

        <div className="mnav-dests">
          {MEGA_EXPEDITIONS.Rishikesh.map((item) => (
            <button
              key={item.id}
              type="button"
              tabIndex={mobileOpen ? 0 : -1}
              onClick={(event) => navigateToSection(item.target, event)}
            >
              <img src={item.image} alt={item.title} loading="lazy" />
              <span>{item.title}</span>
            </button>
          ))}
        </div>

        <p style={{ marginTop: 24, opacity: 0.8, fontSize: 14 }}>
          Base camp dispatch:{' '}
          <a href="tel:+911355550147" className="link-u">
            +91 135 555 0147
          </a>
          {' · '}
          <a
            href={buildWhatsAppUrl(
              'Hi OkGhumo Base Camp! Need assistance with our Rishikesh trip.',
              businessNumber
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="link-u"
          >
            WhatsApp {formatWhatsAppDisplay(businessNumber)}
          </a>
        </p>
      </div>
    </>
  );
}
