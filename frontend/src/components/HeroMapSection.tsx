import { useMemo, useRef, type CSSProperties } from 'react';
import {
  HERO_POSTCARDS,
  HERO_ROUTE_POINTS,
  HERO_WAYPOINTS,
} from '../data/okghumoEditorial';
import { useScrollProgress } from '../hooks/useMotionPrimitives';
import { Compass, Contours, Graticule, smoothPath } from './TopographySvg';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildWhatsAppUrl } from '../utils/whatsapp';

export interface HeroMapSectionProps {
  openSeatsCount: number;
  onAskReceptionist: () => void;
  onOpenOwner: () => void;
  businessNumber?: string | null;
}

export default function HeroMapSection({
  openSeatsCount,
  onAskReceptionist,
  onOpenOwner,
  businessNumber,
}: HeroMapSectionProps) {
  const heroRef = useRef<HTMLElement>(null);
  const progress = useScrollProgress(heroRef);
  const routeD = useMemo(() => smoothPath(HERO_ROUTE_POINTS, 0.5), []);

  return (
    <section ref={heroRef} className="hero" aria-label="Rishikesh Ganga expedition map">
      <div className="hero-pin">
        <div className="hero-map">
          <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <Contours w={1600} h={900} seed={17} peaks={6} rings={7} />
            <Graticule w={1600} h={900} step={90} />
            <Compass x={1440} y={760} s={1.15} color="var(--ink)" />

            <path className="route-dash" d={routeD} />
            <path
              className="route-path"
              d={routeD}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={1 - (0.55 + 0.45 * progress)}
            />

            {HERO_WAYPOINTS.map((wp) => (
              <g key={wp.id} transform={`translate(${wp.x} ${wp.y})`}>
                {wp.major && <circle className="pin-ring" r={10} />}
                <circle className="pin-dot" r={wp.major ? 4.5 : 3} />
                <text className="map-label" x={10} y={-8}>
                  {wp.label}
                </text>
              </g>
            ))}
          </svg>
        </div>

        <div className="hero-cards" aria-hidden="true">
          {HERO_POSTCARDS.map((card, idx) => (
            <figure
              key={card.id}
              className="postcard"
              style={
                {
                  left: card.left,
                  top: card.top,
                  '--r': card.rotate,
                  transform: `translate3d(0, ${Math.round(progress * (idx % 2 === 0 ? -24 : 18))}px, 0) rotate(${card.rotate})`,
                } as CSSProperties
              }
            >
              <img src={card.image} alt="" decoding="async" />
              <span>{card.caption}</span>
            </figure>
          ))}
        </div>

        <div className="hero-badge" aria-label={`${openSeatsCount} open seats across Saturday base schedule`}>
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <defs>
              <path
                id="hero-badge-ring"
                d="M 60,60 m -44,0 a 44,44 0 1,1 88,0 a 44,44 0 1,1 -88,0"
              />
            </defs>
            <text fill="currentColor" fontSize="8.4" fontWeight="700" letterSpacing="2.1">
              <textPath href="#hero-badge-ring">
                SATURDAY BASE SCHEDULE · SMALL GROUPS ·{' '}
              </textPath>
            </text>
          </svg>
          <div>
            <strong>{openSeatsCount}</strong>
            <small>open seats</small>
          </div>
        </div>

        <div className="wrap hero-copy">
          <span className="eyebrow">Collect Moments, Not Things · 9 Destinations · 252 Experiences</span>
          <h1>
            Rapids <em>woven</em> by hand.
          </h1>
          <div className="hero-row">
            <p>
              Hand-picked adventures across Rishikesh, Mussoorie, Jaipur, Tehri, Jim Corbett, Goa,
              Manali, Mount Abu, and Bir Billing. Pay 10% to book or lock a live 15-minute hold.
            </p>
            <div className="hero-actions">
              <button type="button" className="btn sun" onClick={onAskReceptionist}>
                Ask AI Receptionist <span className="arrow" aria-hidden="true">→</span>
              </button>
              <a
                href={buildWhatsAppUrl(
                  'Hi OkGhumo! I want to check Saturday 16km Shivpuri rafting & 83m bungee seats in Rishikesh.',
                  businessNumber
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="btn wa"
                data-testid="hero-whatsapp"
              >
                <WhatsAppIcon className="w-4 h-4" />
                WhatsApp Desk
              </a>
              <button type="button" className="btn ghost" onClick={onOpenOwner}>
                Open Owner Console
              </button>
            </div>
            <span className="scroll-cue" aria-hidden="true">
              <i />
              Scroll for live departures
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
