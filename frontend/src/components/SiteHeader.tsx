import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { HealthReady } from '../api';
import { LogoMark } from './TopographySvg';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildWhatsAppUrl, formatWhatsAppDisplay } from '../utils/whatsapp';

export type AppView = 'customer' | 'owner' | 'trip-pass' | 'group-passport';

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

const CDN = 'https://d1kxjw4xo8k4dx.cloudfront.net/uploads/images';

const MEGA_EXPEDITIONS: Record<'Uttarakhand' | 'All India', MegaExpeditionCard[]> = {
  Uttarakhand: [
    {
      id: 'rishikesh-hub',
      title: 'Rishikesh',
      meta: '160 activities · From ₹500',
      image: `${CDN}/rishikesh-destination-image.avif`,
      target: '#expeditions',
    },
    {
      id: 'mussoorie-hub',
      title: 'Mussoorie',
      meta: '34 activities · From ₹300',
      image: `${CDN}/mussorie-destination-image.avif`,
      target: '#expeditions',
    },
    {
      id: 'tehri-hub',
      title: 'Tehri Lake',
      meta: '12 water sports · From ₹300',
      image: `${CDN}/tehri-destination-image.avif`,
      target: '#expeditions',
    },
    {
      id: 'jim-corbett-hub',
      title: 'Jim Corbett',
      meta: '6 jumps · 147m ₹5,800',
      image: `${CDN}/jimcorbett.avif`,
      target: '#expeditions',
    },
    {
      id: 'shivpuri-16km',
      title: '16km Rafting',
      meta: 'Shivpuri · ₹1,000',
      image: `${CDN}/1774815317587-nc19k1l1-WhatsApp_Image_2026-03-30_at_01.41.01__2_.jpeg`,
      target: '#departures',
    },
    {
      id: 'bungee-83m',
      title: '83m OG Bungee',
      meta: 'Jumpin Heights · ₹4,300',
      image: `${CDN}/1774810087476-ajumx55q-1773671626234-di2yqfh9-Jumpin_4.png`,
      target: '#departures',
    },
  ],
  'All India': [
    {
      id: 'jaipur-hub',
      title: 'Jaipur',
      meta: '32 tours & safaris · ₹250+',
      image: `${CDN}/Jaipur+-+bucketlistt.com+(cities+page).webp`,
      target: '#expeditions',
    },
    {
      id: 'mount-abu-hub',
      title: 'Mount Abu',
      meta: '10,000ft Skydive · ₹35,399',
      image: `${CDN}/file_00000000100c81f5b89b0da01e70867f.avif`,
      target: '#expeditions',
    },
    {
      id: 'goa-hub',
      title: 'Goa',
      meta: '61m & Mayem Bungy · ₹3,250',
      image: `${CDN}/Goa-destination-image.avif`,
      target: '#expeditions',
    },
    {
      id: 'manali-hub',
      title: 'Manali',
      meta: '65m Bungee · ₹3,500',
      image: `${CDN}/manali-image.avif`,
      target: '#expeditions',
    },
    {
      id: 'bir-billing-hub',
      title: 'Bir Billing',
      meta: 'Himachal · Coming Soon',
      image: `${CDN}/birblings-image.avif`,
      target: '#expeditions',
    },
    {
      id: 'maa-ganga-219m',
      title: '219m Maa Ganga',
      meta: 'India’s Highest · ₹5,800',
      image: `${CDN}/MaaGangaBungee.webp`,
      target: '#expeditions',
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
  const [region, setRegion] = useState<'Uttarakhand' | 'All India'>('Uttarakhand');

  const lastScrollY = useRef(0);
  const closeTimer = useRef<number | undefined>(undefined);
  const headerRef = useRef<HTMLElement | null>(null);
  const megaOpenBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobileDrawerRef = useRef<HTMLDivElement | null>(null);
  const mobileCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobileOpenBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileOpenRef = useRef(false);

  useEffect(() => {
    let rafId = 0;
    const updateScroll = () => {
      rafId = 0;
      const y = window.scrollY;
      setCompact(y > 30);
      if (y > 500 && y > lastScrollY.current + 4) {
        setHidden(true);
      } else if (y < lastScrollY.current - 4 || y < 500) {
        setHidden(false);
      }
      lastScrollY.current = y;
    };
    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(updateScroll);
    };

    updateScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
    };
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
    if (mobileOpen) {
      wasMobileOpenRef.current = true;
      window.setTimeout(() => mobileCloseBtnRef.current?.focus(), 0);
    } else if (wasMobileOpenRef.current) {
      wasMobileOpenRef.current = false;
      mobileOpenBtnRef.current?.focus();
    }
    return () => {
      document.documentElement.style.overflow = '';
    };
  }, [mobileOpen]);

  useEffect(() => {
    if (!megaOpen && !mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const wasMega = megaOpen;
        setMegaOpen(false);
        setMobileOpen(false);
        if (wasMega) {
          megaOpenBtnRef.current?.focus();
        }
        return;
      }
      if (event.key === 'Tab' && mobileOpen && mobileDrawerRef.current) {
        const focusable = Array.from(
          mobileDrawerRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.tabIndex !== -1);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [megaOpen, mobileOpen]);

  useEffect(() => {
    if (!megaOpen) return;
    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null;
      if (headerRef.current && target && !headerRef.current.contains(target)) {
        setMegaOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [megaOpen]);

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
        ref={headerRef}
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
              ref={megaOpenBtnRef}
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
              Owner Console
            </button>
            <button
              type="button"
              className={view === 'trip-pass' ? 'on' : undefined}
              data-testid="nav-trip-pass"
              onClick={() => {
                setMegaOpen(false);
                onSwitchView('trip-pass');
              }}
            >
              Trip Pass
            </button>
            <button
              type="button"
              className={view === 'group-passport' ? 'on' : undefined}
              data-testid="nav-group-passport"
              onClick={() => {
                setMegaOpen(false);
                onSwitchView('group-passport');
              }}
            >
              Passport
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
              ref={mobileOpenBtnRef}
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
                {(['Uttarakhand', 'All India'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={`chip${region === tab ? ' on' : ''}`}
                    aria-pressed={region === tab}
                    data-testid={`mega-tab-${tab.toLowerCase().replace(/\s+/g, '-')}`}
                    tabIndex={megaOpen ? 0 : -1}
                    onClick={() => setRegion(tab)}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <a
                href="#expeditions"
                className="link-u"
                data-testid="mega-all"
                tabIndex={megaOpen ? 0 : -1}
                onClick={(event) => navigateToSection('#expeditions', event)}
              >
                All 9 Destinations &amp; 252 Experiences →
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
                  <img src={card.image} alt={card.title} width={240} height={180} loading="lazy" />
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
        ref={mobileDrawerRef}
        className={`mnav${mobileOpen ? ' open' : ''}`}
        data-testid="mobile-menu"
        role={mobileOpen ? 'dialog' : undefined}
        aria-modal={mobileOpen ? true : undefined}
        aria-label="Mobile navigation"
        aria-hidden={!mobileOpen}
      >
        <div className="mnav-top">
          <a href="#top" className="logo" tabIndex={mobileOpen ? 0 : -1} onClick={handleLogoClick}>
            <LogoMark size={30} />
            <span>
              Ok<span className="serif">Ghumo</span>
            </span>
          </a>
          <button
            ref={mobileCloseBtnRef}
            type="button"
            className="icon-btn"
            data-testid="menu-close"
            aria-label="Close menu"
            tabIndex={mobileOpen ? 0 : -1}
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
          <button
            type="button"
            data-testid="m-nav-trip-pass"
            tabIndex={mobileOpen ? 0 : -1}
            onClick={() => {
              setMobileOpen(false);
              onSwitchView('trip-pass');
            }}
          >
            Trip Pass <small>Rebook</small>
          </button>
          <button
            type="button"
            data-testid="m-nav-group-passport"
            tabIndex={mobileOpen ? 0 : -1}
            onClick={() => {
              setMobileOpen(false);
              onSwitchView('group-passport');
            }}
          >
            Group Passport <small>Safety Form</small>
          </button>
        </nav>

        <div className="mnav-dests">
          {[...MEGA_EXPEDITIONS.Uttarakhand.slice(0, 4), ...MEGA_EXPEDITIONS['All India'].slice(0, 5)].map((item) => (
            <button
              key={item.id}
              type="button"
              tabIndex={mobileOpen ? 0 : -1}
              onClick={(event) => navigateToSection(item.target, event)}
            >
              <img src={item.image} alt={item.title} width={240} height={180} loading="lazy" />
              <span>{item.title}</span>
            </button>
          ))}
        </div>

        <p style={{ marginTop: 24, opacity: 0.8, fontSize: 14 }}>
          Booking desk:{' '}
          <a href="tel:+918511838237" className="link-u" tabIndex={mobileOpen ? 0 : -1}>
            +91 85118 38237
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
            tabIndex={mobileOpen ? 0 : -1}
          >
            WhatsApp {formatWhatsAppDisplay(businessNumber)}
          </a>
        </p>
      </div>
    </>
  );
}
