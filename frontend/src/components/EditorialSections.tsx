import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  CheckCircle2,
  Clock,
  Compass as CompassIcon,
  Mic,
  ShieldCheck,
  Waves,
} from 'lucide-react';
import { useAnimatedMetric } from '../hooks/useMotionPrimitives';
import {
  ACTIVITIES,
  type BaseSlotData,
  DESTINATIONS,
  FIELD_STORIES,
  KEY_METRICS,
  MOSAIC_ZONES,
  OKGHUMO_PROMISES,
  RIVER_CALENDAR_MONTHS,
  RIVER_ROUTE_STOPS,
  SAFETY_FAQS,
  TRAVELLER_POSTCARDS,
  TRIP_STYLES,
} from '../data/okghumoEditorial';
import { Compass, Contours, Graticule, smoothPath } from './TopographySvg';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildWhatsAppUrl } from '../utils/whatsapp';

type Departure = BaseSlotData & { canBook: boolean };

export interface DeparturesBoardSectionProps {
  slots: Departure[];
  status: 'loading' | 'sample' | 'live';
  onSelectPrompt: (prompt: string) => void;
  businessNumber?: string | null;
}

export interface EditorialShowcaseProps {
  onSelectPrompt: (prompt: string) => void;
  onOpenOwner: () => void;
  businessNumber?: string | null;
}

export function DepartureTicker({ slots, sample }: { slots: Departure[]; sample: boolean }) {
  if (!slots.length) return null;
  const items = [...slots, ...slots];

  return (
    <div className="ticker" aria-label={sample ? 'Sample weekend departures' : 'Live weekend departures'}>
      <div className="ticker-track">
        {items.map((slot, idx) => (
          <div key={`${slot.slot_id}-${idx}`} className="ticker-item" aria-hidden={idx >= slots.length}>
            <b>{slot.label}</b>
            <span className="serif">{slot.activityName}</span>
            <span>
              {sample ? 'Sample departure' : slot.canBook ? `${slot.available}/${slot.capacity} open` : 'Unavailable'}
            </span>
            <span>₹{slot.pricePerPerson.toLocaleString('en-IN')}</span>
            <i className="sep" aria-hidden="true" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DeparturesBoardSection({
  slots,
  status,
  onSelectPrompt,
  businessNumber,
}: DeparturesBoardSectionProps) {
  return (
    <section id="departures" className="sec">
      <div className="wrap">
        <div className="sec-head" data-reveal="">
          <div>
            <span className="eyebrow">Saturday &amp; Sunday Base Schedule</span>
            <h2>
              Live <em>departures</em> &amp; capacity
            </h2>
          </div>
          <div className="side">
            <p>
              Weekend departures for 16km Shivpuri rafting and 83m Jumpin Heights bungee.
            </p>
            <span className={`pill ${status === 'live' ? 'ok' : 'low'}`} role="status">
              <span className="dot" aria-hidden="true" />
              {status === 'loading' ? 'Connecting to Rishikesh dispatch…'
                : status === 'sample' ? 'Showing sample availability. Check with the desk before booking.'
                : 'Live availability'}
            </span>
          </div>
        </div>

        <div className="board" data-reveal="">
          {slots.length === 0 && <p>No departures are scheduled right now.</p>}
          {slots.map((slot) => {
            const { available, canBook } = slot;
            const sample = status !== 'live';
            const canAsk = sample || canBook;
            const filledPct = Math.round(((slot.capacity - available) / slot.capacity) * 100);
            const isLow = available > 0 && available <= 3;

            return (
              <div key={slot.slot_id} className="board-row">
                <div className="board-date">
                  <strong>{slot.timeShort}</strong>
                  <span>{slot.meridiem}</span>
                </div>

                <div className="board-title">
                  <img src={slot.image} alt={slot.activityName} width={64} height={64} loading="lazy" decoding="async" />
                  <div>
                    <h3>{slot.activityName}</h3>
                    <small>
                      {slot.label} · {slot.dayLabel}
                    </small>
                  </div>
                </div>

                <div>
                  <div className="text-sm font-semibold">
                    {sample ? `${available} of ${slot.capacity} open in sample` : canBook ? `${available} of ${slot.capacity} open` : available === 0 ? 'Sold out' : 'Booking closed'}
                  </div>
                  <div className={`seatbar${isLow ? ' low' : ''}`} aria-hidden="true">
                    <i style={{ width: `${filledPct}%` }} />
                  </div>
                </div>

                <div>
                  <span
                    className={`pill ${
                      sample ? 'low' : !canBook ? 'full' : isLow ? 'low' : 'ok'
                    }`}
                  >
                    <span
                      className={isLow ? 'dot pulse' : 'dot'}
                      aria-hidden="true"
                    />
                    {sample ? 'Sample' : !canBook ? (available === 0 ? 'Full' : 'Closed') : isLow ? 'Low seats' : 'Open'}
                  </span>
                </div>

                <div className="price">
                  {slot.originalPrice && slot.originalPrice > slot.pricePerPerson && (
                    <small style={{ textDecoration: 'line-through', opacity: 0.65 }}>
                      ₹{slot.originalPrice.toLocaleString('en-IN')}
                    </small>
                  )}
                  <strong>₹{slot.pricePerPerson.toLocaleString('en-IN')}</strong>
                  <small>per person</small>
                </div>

                <div className="flex flex-wrap items-center gap-2 justify-end">
                  <button
                    type="button"
                    className="btn sm"
                    disabled={!canAsk}
                    onClick={() => onSelectPrompt(sample ? `Can you check availability for ${slot.label}, ${slot.activityName}?` : slot.holdPrompt)}
                  >
                    {sample ? 'Ask about seats' : 'Hold seats'}
                  </button>
                  {canAsk && (
                    <a
                      href={buildWhatsAppUrl(
                        `Hi OkGhumo! Please check seats for ${slot.label} (${slot.activityName}, ₹${slot.pricePerPerson.toLocaleString('en-IN')}/person).`,
                        businessNumber
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="icon-btn wa-row-btn"
                      title={`Hold ${slot.label} via WhatsApp`}
                      aria-label={`Hold ${slot.label} via WhatsApp`}
                    >
                      <WhatsAppIcon className="w-4 h-4" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function PromiseIcon({ icon }: { icon: (typeof OKGHUMO_PROMISES)[number]['icon'] }) {
  switch (icon) {
    case 'shield':
      return <ShieldCheck className="w-6 h-6" aria-hidden="true" />;
    case 'clock':
      return <Clock className="w-6 h-6" aria-hidden="true" />;
    case 'waves':
      return <Waves className="w-6 h-6" aria-hidden="true" />;
    case 'mic':
      return <Mic className="w-6 h-6" aria-hidden="true" />;
    case 'compass':
      return <CompassIcon className="w-6 h-6" aria-hidden="true" />;
    case 'check':
      return <CheckCircle2 className="w-6 h-6" aria-hidden="true" />;
  }
}

function AnimatedStat({ value, label }: { value: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useAnimatedMetric(value, ref);
  return (
    <div ref={ref} className="stat">
      <strong>{shown}</strong>
      <span className="muted">{label}</span>
    </div>
  );
}

export function EditorialShowcaseSections({
  onSelectPrompt,
  onOpenOwner,
  businessNumber,
}: EditorialShowcaseProps) {
  const [activeStop, setActiveStop] = useState(0);
  const [routeProgress, setRouteProgress] = useState(0);
  const [routeLead, setRouteLead] = useState<{ x: number; y: number } | null>(null);
  const [activeZoneId, setActiveZoneId] = useState<string | null>(null);
  const stopRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const routePathRef = useRef<SVGPathElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const targetY = (window.innerHeight || 800) * 0.42;
        const rects = stopRefs.current.map((el) => (el ? el.getBoundingClientRect() : null));
        const firstRect = rects[0];
        const lastRect = rects[rects.length - 1];
        if (firstRect && lastRect) {
          const firstCenter = firstRect.top + firstRect.height * 0.5;
          const lastCenter = lastRect.top + lastRect.height * 0.5;
          const span = Math.max(1, lastCenter - firstCenter);
          const continuous = Math.max(0, Math.min(1, (targetY - firstCenter) / span));
          setRouteProgress(continuous);
        }

        let bestIdx = 0;
        let bestDist = Infinity;
        rects.forEach((rect, idx) => {
          if (!rect || rect.height === 0) return;
          const center = rect.top + rect.height * 0.5;
          const dist = Math.abs(center - targetY);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = idx;
          }
        });
        if (bestDist < Infinity) {
          setActiveStop(bestIdx);
        }
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);
  const [openFaq, setOpenFaq] = useState<string | null>(SAFETY_FAQS[0].id);
  const [selectedDest, setSelectedDest] = useState<string>('All');

  const filteredActivities = useMemo(
    () =>
      selectedDest === 'All'
        ? ACTIVITIES
        : ACTIVITIES.filter((a) => a.location === selectedDest),
    [selectedDest]
  );

  const fullRoutePath = useMemo(
    () =>
      smoothPath(
        RIVER_ROUTE_STOPS.map(({ x, y }) => ({ x, y })),
        0.5
      ),
    []
  );

  useEffect(() => {
    const pathEl = routePathRef.current;
    if (!pathEl || typeof pathEl.getTotalLength !== 'function') return;
    try {
      const total = pathEl.getTotalLength();
      const pt = pathEl.getPointAtLength(total * routeProgress);
      setRouteLead({ x: pt.x, y: pt.y });
    } catch {
      // ignore in jsdom
    }
  }, [routeProgress, fullRoutePath]);

  const selectStop = (idx: number) => {
    setActiveStop(idx);
    const totalStops = Math.max(1, RIVER_ROUTE_STOPS.length - 1);
    setRouteProgress(idx / totalStops);
  };

  return (
    <>
      <section id="expeditions" className="sec">
        <div className="wrap">
          <div className="sec-head" data-reveal="">
            <div>
              <span className="eyebrow">9 Destinations · 252 Verified Experiences</span>
              <h2>
                All locations &amp; <em>experiences</em>
              </h2>
            </div>
            <div className="side">
              <p>
                Explore Rishikesh (160), Mussoorie (34), Jaipur (32), Tehri (12), Jim Corbett (6),
                Goa (3), Manali (2), Mount Abu (2), and Bir Billing. Pay 10% to reserve.
              </p>
            </div>
          </div>

          <div className="mosaic" data-reveal="">
            {MOSAIC_ZONES.map((zone) => {
              const isOpen = activeZoneId === zone.id;
              return (
                <button
                  key={zone.id}
                  type="button"
                  className={`dcard${isOpen ? ' is-open' : ''}`}
                  aria-expanded={isOpen}
                  onClick={() => {
                    if (typeof window !== 'undefined' && window.innerWidth <= 900 && !isOpen) {
                      setActiveZoneId(zone.id);
                      return;
                    }
                    onSelectPrompt(zone.prompt);
                  }}
                >
                  <img src={zone.image} alt={zone.title} loading="lazy" decoding="async" />
                  <span className="dcard-tap-hint" aria-hidden="true">
                    i
                  </span>
                  <span className="dcard-cap">
                    <span>
                      <h3>{zone.title}</h3>
                      <small>{zone.subtitle}</small>
                    </span>
                    <span className="go" aria-hidden="true">
                      →
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="dest-chips-scroll flex flex-wrap gap-2 mt-10" data-reveal="">
            <button
              type="button"
              aria-pressed={selectedDest === 'All'}
              onClick={() => setSelectedDest('All')}
              className={`chip${selectedDest === 'All' ? ' on' : ''}`}
            >
              All 9 Locations ({ACTIVITIES.length} Featured · 252 Total)
            </button>
            {DESTINATIONS.map((dest) => (
              <button
                key={dest.id}
                type="button"
                aria-pressed={selectedDest === dest.name}
                onClick={() => {
                  if (dest.comingSoon) {
                    onSelectPrompt(dest.prompt);
                  } else {
                    setSelectedDest(dest.name);
                  }
                }}
                className={`chip${selectedDest === dest.name ? ' on' : ''}`}
              >
                {dest.name} · {dest.comingSoon ? 'Coming Soon' : `${dest.activitiesCount}`}
              </button>
            ))}
          </div>

          <div className="grid g4 mt-6" data-reveal="">
            {filteredActivities.map((act) => (
              <article key={act.activity_id} className="pcard">
                <div className="pcard-img">
                  <img src={act.image} alt={act.name} loading="lazy" decoding="async" />
                  <div className="pcard-tags">
                    <span className="pill">{act.grade}</span>
                    <span className="pill glacier">{act.groupRule}</span>
                  </div>
                </div>
                <div className="pcard-body">
                  <small className="muted text-xs font-semibold uppercase tracking-wider">
                    {act.operatorName}
                  </small>
                  <h3>{act.name}</h3>
                  <p className="muted text-sm">{act.tagline}</p>
                  <div className="pcard-meta">
                    <span>{act.ageRange}</span>
                    <span>{act.weightRange}</span>
                  </div>
                  <div className="pcard-foot">
                    <div className="price">
                      {act.originalPrice ? (
                        <small style={{ textDecoration: 'line-through', opacity: 0.7 }}>
                          ₹{act.originalPrice.toLocaleString('en-IN')}
                        </small>
                      ) : (
                        <small>Pay 10% to book</small>
                      )}
                      <strong>₹{act.pricePerPerson.toLocaleString('en-IN')}</strong>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => onSelectPrompt(act.prompt)}
                      >
                        Ask &amp; Hold
                      </button>
                      <a
                        href={buildWhatsAppUrl(
                          `Hi! I want to book ${act.name} in ${act.location} (₹${act.pricePerPerson.toLocaleString('en-IN')}/person).`,
                          businessNumber
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="icon-btn wa-row-btn"
                        title={`WhatsApp about ${act.name}`}
                        aria-label={`WhatsApp about ${act.name}`}
                      >
                        <WhatsAppIcon className="w-4 h-4" />
                      </a>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="route" className="sec ink route-sec">
        <div className="wrap">
          <div className="sec-head" data-reveal="">
            <div>
              <span className="eyebrow">Shivpuri → Laxman Jhula</span>
              <h2>
                The 16km <em>river route</em>
              </h2>
            </div>
            <div className="side">
              <p>
                Click or hover any waypoint to trace safety checkpoints from Tapovan gear fitting
                through Mohanchatti canyon to NIM Beach.
              </p>
            </div>
          </div>

          <div className="route-grid">
            <div className="route-map" data-reveal="">
              <svg viewBox="0 0 600 600" aria-label="16km Shivpuri river corridor map">
                <Contours w={600} h={600} seed={11} peaks={4} rings={6} />
                <Graticule w={600} h={600} step={75} />
                <Compass x={520} y={76} s={0.85} color="var(--paper)" />

                <path className="route-dash" d={fullRoutePath} />
                <path
                  ref={routePathRef}
                  className="route-path"
                  d={fullRoutePath}
                  pathLength={1}
                  strokeDasharray="1"
                  strokeDashoffset={1 - routeProgress}
                  style={{ transition: 'stroke-dashoffset 260ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                />

                {RIVER_ROUTE_STOPS.map((stop, idx) => {
                  const isActive = idx === activeStop;
                  const threshold = idx / Math.max(1, RIVER_ROUTE_STOPS.length - 1);
                  const reached = routeProgress >= threshold * 0.94;
                  return (
                    <g
                      key={stop.id}
                      transform={`translate(${stop.x} ${stop.y})`}
                      style={{ opacity: reached || isActive ? 1 : 0.45, transition: 'opacity 320ms ease' }}
                    >
                      {isActive && <circle className="pin-ring" r={12} />}
                      <circle
                        className="pin-dot"
                        r={isActive ? 5.5 : 3.5}
                        style={{ transition: 'r 260ms ease' }}
                      />
                      <text className="map-label" x={12} y={-8}>
                        {stop.step} · {stop.name.split(' ')[0]}
                      </text>
                    </g>
                  );
                })}

                {routeLead && (
                  <g transform={`translate(${routeLead.x} ${routeLead.y})`} style={{ transition: 'transform 180ms linear' }}>
                    <circle className="route-lead-halo" r={14} />
                    <circle className="route-lead-core" r={5} />
                  </g>
                )}
              </svg>
              <span
                className="pill glacier"
                style={{ position: 'absolute', left: 16, bottom: 16 }}
              >
                STOP {activeStop + 1} / {RIVER_ROUTE_STOPS.length}
              </span>
            </div>

            <div className="route-days" data-reveal="">
              {RIVER_ROUTE_STOPS.map((stop, idx) => (
                <button
                  key={stop.id}
                  ref={(el) => {
                    stopRefs.current[idx] = el;
                  }}
                  type="button"
                  aria-pressed={activeStop === idx}
                  className={`rday${activeStop === idx ? ' on' : ''} w-full bg-transparent border-t-0 border-x-0 text-left`}
                  onClick={() => selectStop(idx)}
                  onMouseEnter={() => selectStop(idx)}
                >
                  <div className="rday-n">
                    Stop
                    <strong>{stop.step}</strong>
                  </div>
                  <div>
                    <div className="text-xs uppercase tracking-widest muted">{stop.km}</div>
                    <h3>{stop.name}</h3>
                    <p>{stop.summary}</p>
                    <div className="rday-meta">
                      {stop.tags.map((tag) => (
                        <span key={tag} className="pill">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section id="styles" className="sec">
        <div className="wrap">
          <div className="sec-head" data-reveal="">
            <div>
              <span className="eyebrow">Six Ways To Run The Gorge</span>
              <h2>
                Pick your <em>tempo</em>
              </h2>
            </div>
            <div className="side">
              <p>
                From sunrise whitewater runs and 83m vertical leaps to all-ages riverside bonfires
                and 6→9 squad holds.
              </p>
            </div>
          </div>
        </div>

        <div className="hscroll overflow-x-auto" data-reveal="">
          <div className="hscroll-track">
            {TRIP_STYLES.map((styleCard) => (
              <article key={styleCard.id} className="style-card">
                <img src={styleCard.image} alt={styleCard.title} loading="lazy" decoding="async" />
                <span className="n">{styleCard.tag}</span>
                <div className="lbl">
                  <h3>{styleCard.title}</h3>
                  <p>{styleCard.subtitle}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="sec ink">
        <div className="wrap">
          <div className="stats" data-reveal="">
            {KEY_METRICS.map((metric) => (
              <AnimatedStat key={metric.value} value={metric.value} label={metric.label} />
            ))}
          </div>
        </div>
      </section>

      <section className="sec">
        <div className="wrap">
          <div className="sec-head" data-reveal="">
            <div>
              <span className="eyebrow">Operational Guarantees</span>
              <h2>
                Built for <em>real</em> river desks
              </h2>
            </div>
            <div className="side">
              <p>
                Every hold, safety block, and claim stays verifiable against MongoDB snapshots
                instead of ungrounded chat promises.
              </p>
            </div>
          </div>

          <div className="grid g3" data-reveal="">
            {OKGHUMO_PROMISES.map((item) => (
              <div key={item.id} className="promise">
                <div className="ico">
                  <PromiseIcon icon={item.icon} />
                </div>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="sec paper2">
        <div className="wrap">
          <div className="sec-head" data-reveal="">
            <div>
              <span className="eyebrow">Postcards From Tapovan</span>
              <h2>
                Synthetic callers in <em>practice</em>
              </h2>
            </div>
            <div className="side">
              <p>
                Every seeded persona in the simulator maps to a real Saturday camp edge case: group
                resizing, weight limits, medical escalation, and DNC recovery.
              </p>
            </div>
          </div>
        </div>

        <div className="cards-rail" data-reveal="">
          {TRAVELLER_POSTCARDS.map((card) => (
            <article
              key={card.id}
              className="rcard"
              style={{ '--r': card.rotate } as CSSProperties}
            >
              <div>
                <div className="stars" aria-hidden="true">
                  {card.rating}
                </div>
                <h3>“{card.quote}”</h3>
                <p>{card.note}</p>
                <div className="who">
                  <strong>{card.author}</strong>
                  <small>{card.trip}</small>
                </div>
              </div>
              <div className="stamp" aria-hidden="true">
                <div className="stamp-in">
                  <div>
                    <span>{card.stampTop}</span>
                    <b>{card.stampValue}</b>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section id="stories" className="sec">
        <div className="wrap">
          <div className="sec-head" data-reveal="">
            <div>
              <span className="eyebrow">Base Camp Dispatches</span>
              <h2>
                Field <em>notes</em> from the ghat
              </h2>
            </div>
            <div className="side">
              <p>
                Practical briefings from our Shivpuri and Mohanchatti crew before your weekend
                report time.
              </p>
            </div>
          </div>

          <div className="grid g3" data-reveal="">
            {FIELD_STORIES.map((story) => (
              <article key={story.id} className="scard">
                <div className="img">
                  <img src={story.image} alt={story.title} loading="lazy" decoding="async" />
                </div>
                <div className="meta">
                  <span>{story.date}</span>
                  <span>·</span>
                  <span>{story.readTime}</span>
                </div>
                <h3>{story.title}</h3>
                <p className="muted text-sm">{story.excerpt}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="calendar" className="sec paper2">
        <div className="wrap">
          <div className="sec-head" data-reveal="">
            <div>
              <span className="eyebrow">Ganga Seasonal Window</span>
              <h2>
                When the <em>rapids</em> run
              </h2>
            </div>
            <div className="side">
              <p>
                Select any open rapid month (Oct–Jun) to ask about availability. July through
                September stays closed for monsoon safety.
              </p>
            </div>
          </div>

          <div className="cal" data-reveal="">
            {RIVER_CALENDAR_MONTHS.map((m, idx) => (
              <button
                key={m.month}
                type="button"
                className={`cal-m${m.closed ? ' closed' : ''}`}
                style={{ '--i': idx } as CSSProperties}
                disabled={Boolean(m.closed)}
                title={m.note}
                onClick={() =>
                  onSelectPrompt(
                    `Check 16km Shivpuri rafting availability and river conditions for ${m.month}`
                  )
                }
              >
                <span className="bar">
                  <i style={{ height: `${m.heightPct}%` }} />
                </span>
                <span className="lbl">{m.month}</span>
                <span className="cnt">
                  {m.closed ? '0 dep.' : `${m.departures} dep.`}
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section id="faq" className="sec">
        <div className="wrap">
          <div className="sec-head" data-reveal="">
            <div>
              <span className="eyebrow">Safety &amp; Policy Rules</span>
              <h2>
                Questions answered <em>honestly</em>
              </h2>
            </div>
            <div className="side">
              <p>
                Hard physical rules verified by the server before a temporary hold can ever be
                created.
              </p>
            </div>
          </div>

          <div className="faq" data-reveal="">
            {SAFETY_FAQS.map((item) => {
              const isOpen = openFaq === item.id;
              return (
                <div key={item.id} className={`faq-item${isOpen ? ' open' : ''}`}>
                  <button
                    type="button"
                    className="faq-q"
                    aria-expanded={isOpen}
                    aria-controls={`${item.id}-panel`}
                    onClick={() => setOpenFaq(isOpen ? null : item.id)}
                  >
                    <span>{item.q}</span>
                    <span className="pm" aria-hidden="true">
                      +
                    </span>
                  </button>
                  <div id={`${item.id}-panel`} className="faq-a" aria-hidden={!isOpen}>
                    <div>
                      <p>{item.a}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="sec tight">
        <div className="wrap">
          <div className="cta-band" data-reveal="">
            <div className="txt">
              <span className="eyebrow" style={{ color: '#fff' }}>
                Zero-Risk Reservation
              </span>
              <h2>Hold seats with zero payment today</h2>
              <p>
                Lock live raft or bungee spots for 15 minutes while your group confirms weights and
                arrival times, or step inside the Operator Console.
              </p>
              <div className="hero-actions">
                <button
                  type="button"
                  className="btn light"
                  onClick={() =>
                    onSelectPrompt('Hold seats for Saturday 16km Shivpuri rafting')
                  }
                >
                  Ask AI Receptionist
                </button>
                <a
                  href={buildWhatsAppUrl(
                    'Hi OkGhumo! Please hold seats for Saturday 16km Shivpuri rafting in Rishikesh.',
                    businessNumber
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn wa"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                  Hold on WhatsApp
                </a>
                <button type="button" className="btn ghost" onClick={onOpenOwner}>
                  Owner Console
                </button>
              </div>
            </div>
            <div className="ph">
              <img
                src="https://d1kxjw4xo8k4dx.cloudfront.net/uploads/images/1774815653128-v5lychj6-WhatsApp_Image_2026-03-30_at_01.50.36.jpeg"
                alt="16 KM Shivpuri River Rafting in Rishikesh"
                loading="lazy"
                decoding="async"
              />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
