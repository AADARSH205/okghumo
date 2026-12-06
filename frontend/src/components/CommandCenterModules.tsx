import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Mic,
  PhoneOff,
  Search,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import type {
  DashboardActivityEvent,
  DashboardBookingItem,
  DashboardState,
  PromiseBoardResponse,
  RescueLedgerResponse,
  SlotItem,
} from '../api';
import { buildWhatsAppUrl } from '../utils/whatsapp';
import { formatSlotStatus } from './commandCenterCopy';
import { WhatsAppIcon } from './WhatsAppFloat';

export type ExtendedCommandTab =
  | 'overview'
  | 'bookings'
  | 'promises'
  | 'operations'
  | 'rescue'
  | 'roster'
  | 'channels'
  | 'live_chat'
  | 'gaps'
  | 'claims'
  | 'calculator'
  | 'analytics';

function fmtTime(iso?: string): string {
  if (!iso) return 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

export function GlobalCommandSearch({
  state,
  onNavigateTab,
  onInspectCustomer,
  onInspectTrip,
}: {
  state: DashboardState | null;
  onNavigateTab: (tab: ExtendedCommandTab) => void;
  onInspectCustomer: (leadId: string) => void;
  onInspectTrip: (slot: SlotItem) => void;
}) {
  const [query, setQuery] = useState('');

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !state) return null;

    const shortcuts: Array<{ label: string; tab: ExtendedCommandTab }> = (
      [
        { label: 'Open Business Overview', tab: 'overview' as const },
        { label: 'Open All Bookings Directory', tab: 'bookings' as const },
        { label: 'Open Active Trips & Live Seats', tab: 'operations' as const },
        { label: 'Open To-Do & Callbacks Queue', tab: 'promises' as const },
        { label: 'Open Cancelled Trips & Rescue', tab: 'rescue' as const },
        { label: 'Open Guest Check-In Roster', tab: 'roster' as const },
        { label: 'Open Voice & WhatsApp Status', tab: 'channels' as const },
        { label: 'Open Support Messages', tab: 'live_chat' as const },
        { label: 'Open Teach AI Answers', tab: 'gaps' as const },
      ]
    ).filter((s) => s.label.toLowerCase().includes(q));

    const bookings = (state.all_bookings || state.bookings || []).filter(
      (b) =>
        b.booking_id.toLowerCase().includes(q) ||
        (b.customer_name || '').toLowerCase().includes(q) ||
        (b.customer_phone || '').toLowerCase().includes(q) ||
        (b.slot_label || b.slot_id).toLowerCase().includes(q)
    );

    const trips = (state.slots || []).filter(
      (s) => s.slot_id.toLowerCase().includes(q) || s.label.toLowerCase().includes(q)
    );

    const customers = (state.customers_summary?.customers || []).filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.lead_id.toLowerCase().includes(q)
    );

    return {
      shortcuts: shortcuts.slice(0, 4),
      bookings: bookings.slice(0, 5),
      trips: trips.slice(0, 4),
      customers: customers.slice(0, 5),
    };
  }, [query, state]);

  const hasMatches =
    results &&
    (results.shortcuts.length > 0 ||
      results.bookings.length > 0 ||
      results.trips.length > 0 ||
      results.customers.length > 0);

  return (
    <div className="relative" data-testid="command-search">
      <div className="flex items-center gap-2 px-3.5 py-2 rounded-full border border-[var(--line)]" style={{ background: 'var(--card)' }}>
        <Search className="w-4 h-4 muted shrink-0" aria-hidden="true" />
        <input
          type="search"
          aria-label="Command search across bookings, guests, trips, and shortcuts"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search booking ID, guest name, phone, trip, or type 'bookings' / 'rescue'…"
          className="w-full bg-transparent text-sm outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="text-xs muted font-semibold"
            aria-label="Clear search"
          >
            Clear
          </button>
        )}
      </div>

      {results && (
        <div
          className="panel mt-2 space-y-3 z-30 relative"
          style={{ boxShadow: '0 18px 40px -16px rgba(29,36,48,0.22)' }}
          data-testid="command-search-results"
        >
          {!hasMatches ? (
            <p className="text-sm muted">No matching bookings, customers, trips, or shortcuts for &ldquo;{query}&rdquo;.</p>
          ) : (
            <>
              {results.shortcuts.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-semibold uppercase tracking-[0.08em] muted">Jump To Section</div>
                  <div className="flex flex-wrap gap-1.5">
                    {results.shortcuts.map((sc) => (
                      <button
                        key={sc.tab}
                        type="button"
                        className="chip text-xs"
                        onClick={() => {
                          onNavigateTab(sc.tab);
                          setQuery('');
                        }}
                      >
                        {sc.label} →
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.bookings.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-[0.08em] muted">Bookings</div>
                  {results.bookings.map((bk) => (
                    <button
                      key={bk.booking_id}
                      type="button"
                      onClick={() => {
                        onInspectCustomer(bk.lead_id);
                        setQuery('');
                      }}
                      className="card w-full text-left flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <strong>{bk.booking_id}</strong> · {bk.customer_name} ({bk.seats} seats)
                        <div className="text-xs muted">{bk.slot_label || bk.slot_id} · {bk.customer_phone}</div>
                      </div>
                      <span className="pill ok">{bk.status} · ₹{bk.total_price.toLocaleString('en-IN')}</span>
                    </button>
                  ))}
                </div>
              )}

              {results.trips.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-[0.08em] muted">Trips &amp; Slots</div>
                  {results.trips.map((sl) => (
                    <button
                      key={sl.slot_id}
                      type="button"
                      onClick={() => {
                        onInspectTrip(sl);
                        setQuery('');
                      }}
                      className="card w-full text-left flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <strong>{sl.label}</strong>
                        <div className="text-xs muted">{sl.confirmed_seats}/{sl.capacity} confirmed · {sl.available} free</div>
                      </div>
                      <span className="pill">{sl.status}</span>
                    </button>
                  ))}
                </div>
              )}

              {results.customers.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-[0.08em] muted">Customers</div>
                  {results.customers.map((c) => (
                    <button
                      key={c.lead_id}
                      type="button"
                      onClick={() => {
                        onInspectCustomer(c.lead_id);
                        setQuery('');
                      }}
                      className="card w-full text-left flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <strong>{c.name}</strong> · <span className="text-xs muted">{c.phone}</span>
                      </div>
                      <span className="pill glacier">{c.bookings_count} booking(s)</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function SmartOperationalAlerts({
  state,
  promiseBoard,
  rescueLedger,
  onNavigateTab,
  onInspectTrip,
}: {
  state: DashboardState;
  promiseBoard: PromiseBoardResponse | null;
  rescueLedger: RescueLedgerResponse | null;
  onNavigateTab: (tab: ExtendedCommandTab) => void;
  onInspectTrip: (slot: SlotItem) => void;
}) {
  const alerts: Array<{
    id: string;
    severity: 'bad' | 'warn' | 'info';
    title: string;
    whatHappened: string;
    whyItMatters: string;
    actionLabel: string;
    onAction: () => void;
  }> = [];

  const pendingRescue = rescueLedger?.metrics.pending_cases_count ?? 0;
  if (pendingRescue > 0) {
    alerts.push({
      id: 'rescue-pending',
      severity: 'bad',
      title: 'Cancelled Trip Guests Need Rebooking',
      whatHappened: `${pendingRescue} affected booking(s) from a cancelled trip have not finished moving yet.`,
      whyItMatters: `₹${(rescueLedger?.metrics.revenue_at_risk_inr ?? 0).toLocaleString('en-IN')} in booking value is at risk until guests are moved or called.`,
      actionLabel: 'Review Affected Guests',
      onAction: () => onNavigateTab('rescue'),
    });
  }

  const failedWa = rescueLedger?.metrics.delivery_failed_count ?? 0;
  if (failedWa > 0) {
    alerts.push({
      id: 'wa-failed',
      severity: 'bad',
      title: 'WhatsApp Rescue Notification Failed',
      whatHappened: `${failedWa} guest notification(s) failed WhatsApp delivery.`,
      whyItMatters: 'Affected guests may show up at base camp unaware of the schedule change.',
      actionLabel: 'Resend or Call Guests',
      onAction: () => onNavigateTab('rescue'),
    });
  }

  const callbacksCount = promiseBoard?.summary.pending_callbacks ?? state.metrics.needs_owner_call;
  if (callbacksCount > 0) {
    alerts.push({
      id: 'callbacks-open',
      severity: 'warn',
      title: 'Guests Waiting for Owner Callback',
      whatHappened: `${callbacksCount} guest enquiry/safety escalation(s) require human follow-up.`,
      whyItMatters: 'Safety escalations (like medical disclosures) and custom groups cannot be auto-confirmed by Oki.',
      actionLabel: 'Complete Follow-Up',
      onAction: () => onNavigateTab('promises'),
    });
  }

  const safetyCount = state.metrics.safety_blocked ?? 0;
  if (safetyCount > 0) {
    alerts.push({
      id: 'safety-reviews',
      severity: 'warn',
      title: 'Safety Cases Needing Human Review',
      whatHappened: `${safetyCount} participant(s) triggered a safety screening review.`,
      whyItMatters: 'Guides must verify age, weight, and medical clearance before river launch.',
      actionLabel: 'Review Safety Case',
      onAction: () => onNavigateTab('roster'),
    });
  }

  const activeHoldsCount = state.metrics.active_holds;
  if (activeHoldsCount > 0) {
    alerts.push({
      id: 'holds-expiring',
      severity: 'warn',
      title: '15-Minute Seat Holds Awaiting Confirmation',
      whatHappened: `${activeHoldsCount} temporary seat hold(s) are currently locking live inventory.`,
      whyItMatters: 'Unconfirmed holds expire automatically if payment/deposit is not confirmed in time.',
      actionLabel: 'Confirm or Free Seats',
      onAction: () => onNavigateTab('promises'),
    });
  }

  const nearlyFullSlot = state.slots.find((s) => s.status === 'OPEN' && s.available <= 3);
  if (nearlyFullSlot) {
    alerts.push({
      id: `slot-tight-${nearlyFullSlot.slot_id}`,
      severity: 'info',
      title: `${nearlyFullSlot.label} Is Nearly Full`,
      whatHappened: `Only ${nearlyFullSlot.available} free seat(s) remain out of ${nearlyFullSlot.capacity}.`,
      whyItMatters: 'Large groups asking for this time will need to split or choose an alternative departure.',
      actionLabel: 'Inspect Trip',
      onAction: () => onInspectTrip(nearlyFullSlot),
    });
  }

  const lowOccSlots = state.slots.filter(
    (s) => s.status === 'OPEN' && s.capacity > 0 && (s.confirmed_seats + s.held_seats) / s.capacity < 0.35
  );
  if (lowOccSlots.length > 0) {
    alerts.push({
      id: 'low-occupancy',
      severity: 'info',
      title: `${lowOccSlots.length} Trip(s) Have Open Capacity (<35% Booked)`,
      whatHappened: `${lowOccSlots.map((s) => s.label.split('—')[0].trim()).join(', ')} have plenty of open seats.`,
      whyItMatters: 'Ideal target slots for moving rescheduled groups or walk-in enquiries.',
      actionLabel: 'View Trips & Seats',
      onAction: () => onNavigateTab('operations'),
    });
  }

  const pendingGaps = state.knowledge_gaps.filter((g) => g.status === 'PENDING').length;
  if (pendingGaps > 0) {
    alerts.push({
      id: 'gaps-pending',
      severity: 'info',
      title: `${pendingGaps} Unanswered Customer Question(s)`,
      whatHappened: 'Guests asked questions not yet covered by Oki’s approved rules.',
      whyItMatters: 'Approving an answer teaches Oki how to respond automatically next time.',
      actionLabel: 'Teach Oki an Answer',
      onAction: () => onNavigateTab('gaps'),
    });
  }

  if (alerts.length === 0) {
    return (
      <div className="note ok flex items-center gap-2" data-testid="smart-alerts-clear">
        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>All clear — no urgent callbacks, failed deliveries, or cancelled-trip bottlenecks right now.</span>
      </div>
    );
  }

  return (
    <div className="panel space-y-3" data-testid="smart-alerts-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[var(--sun)]" aria-hidden="true" />
            What Needs Your Attention? ({alerts.length})
          </h3>
          <p className="text-xs muted">Live action centre — click any issue below to resolve it directly.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {alerts.map((a) => (
          <div
            key={a.id}
            className="card flex flex-col justify-between gap-3"
            style={{
              borderLeft: `4px solid ${
                a.severity === 'bad' ? 'var(--bad)' : a.severity === 'warn' ? 'var(--sun)' : 'var(--glacier-ink)'
              }`,
            }}
          >
            <div className="space-y-1">
              <div className="font-semibold text-sm">{a.title}</div>
              <p className="text-xs text-[var(--ink-2)]">{a.whatHappened}</p>
              <p className="text-xs muted">Why it matters: {a.whyItMatters}</p>
            </div>
            <div>
              <button type="button" onClick={a.onAction} className="btn sun sm">
                {a.actionLabel}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CommandCentreOverviewTab({
  state,
  promiseBoard,
  rescueLedger,
  onNavigateTab,
  onInspectCustomer,
  onInspectTrip,
  onExportCsv,
}: {
  state: DashboardState;
  promiseBoard: PromiseBoardResponse | null;
  rescueLedger: RescueLedgerResponse | null;
  onNavigateTab: (tab: ExtendedCommandTab) => void;
  onInspectCustomer: (leadId: string) => void;
  onInspectTrip: (slot: SlotItem) => void;
  onExportCsv: () => void;
}) {
  const [feedFilter, setFeedFilter] = useState<'all' | 'chat' | 'voice' | 'whatsapp' | 'ops'>('all');

  const feedItems: DashboardActivityEvent[] = useMemo(() => {
    const raw = state.live_activity_feed || [];
    if (feedFilter === 'all') return raw;
    return raw.filter((ev) => ev.channel === feedFilter);
  }, [state.live_activity_feed, feedFilter]);

  const totalSeats = state.slots.reduce((acc, s) => acc + s.capacity, 0);
  const freeSeats = state.slots.reduce((acc, s) => acc + (s.status === 'OPEN' ? s.available : 0), 0);
  const confirmedRev =
    state.customers_summary?.total_confirmed_revenue_inr ??
    (state.all_bookings || state.bookings || [])
      .filter((b) => b.status === 'CONFIRMED' || b.status === 'RESCHEDULED')
      .reduce((sum, b) => sum + (b.total_price || 0), 0);
  const aiRev = state.customers_summary?.ai_attributed_revenue_inr ?? 0;
  const funnel = state.conversion_funnel;

  return (
    <div className="space-y-6" data-testid="command-overview-tab">
      <SmartOperationalAlerts
        state={state}
        promiseBoard={promiseBoard}
        rescueLedger={rescueLedger}
        onNavigateTab={onNavigateTab}
        onInspectTrip={onInspectTrip}
      />

      {/* Quick Actions Bar */}
      <div className="panel space-y-3">
        <div>
          <h3 className="text-base font-semibold">Quick Actions</h3>
          <p className="text-xs muted">Jump straight to your most common operational tasks.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onNavigateTab('bookings')} className="btn sm">
            View All Bookings ({(state.all_bookings || state.bookings || []).length})
          </button>
          <button type="button" onClick={() => onNavigateTab('operations')} className="btn ghost sm">
            Manage Trips &amp; Seats ({freeSeats} free)
          </button>
          <button type="button" onClick={() => onNavigateTab('promises')} className="btn ghost sm">
            Review Callbacks &amp; Holds ({promiseBoard?.summary.pending_callbacks ?? state.metrics.needs_owner_call})
          </button>
          <button type="button" onClick={() => onNavigateTab('rescue')} className="btn ghost sm">
            Open Rescue Operations ({rescueLedger?.metrics.pending_cases_count ?? 0})
          </button>
          <button type="button" onClick={() => onNavigateTab('channels')} className="btn ghost sm">
            Voice &amp; WhatsApp Status
          </button>
          <button type="button" onClick={onExportCsv} className="btn ghost sm">
            Export Daily CSV
          </button>
        </div>
      </div>

      {/* Today's Operations + Live Business Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-lg font-semibold">Today&apos;s Trips at a Glance</h3>
              <p className="text-xs muted">Click any trip to inspect its bookings, passenger count, and seat actions.</p>
            </div>
            <button type="button" onClick={() => onNavigateTab('operations')} className="link-u text-xs font-semibold">
              Open Full Seat Table →
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {state.slots.map((slot) => {
              const badge = formatSlotStatus(slot.status, slot.available);
              const pct = slot.capacity > 0 ? Math.round(((slot.capacity - slot.available) / slot.capacity) * 100) : 0;
              return (
                <button
                  key={slot.slot_id}
                  type="button"
                  onClick={() => onInspectTrip(slot)}
                  className="card text-left space-y-2 transition-transform hover:-translate-y-0.5"
                  data-testid={`overview-trip-${slot.slot_id}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <strong className="text-sm leading-snug">{slot.label}</strong>
                    <span
                      className={`pill ${badge.pillClass} shrink-0`}
                      style={badge.pillClass === 'full' ? { background: '#f8dcd5', color: 'var(--bad)' } : undefined}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <div className="text-xs muted">
                    {slot.confirmed_seats} confirmed · {slot.held_seats} held · <strong>{slot.available}</strong> free of {slot.capacity} · ₹{slot.price_per_person}/guest
                  </div>
                  <div className={`seatbar${slot.available > 0 && slot.available <= 3 ? ' low' : ''}`} aria-hidden="true">
                    <i style={{ width: `${pct}%` }} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Business Activity Feed */}
        <div className="panel space-y-3">
          <div>
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Activity className="w-4 h-4 text-[var(--sun)]" aria-hidden="true" />
              Live Business Activity
            </h3>
            <p className="text-xs muted">Real-time customer enquiries, AI actions, and operator audit events.</p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'chat', label: 'Web' },
                { id: 'voice', label: 'Voice' },
                { id: 'whatsapp', label: 'WhatsApp' },
                { id: 'ops', label: 'Owner Audit' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFeedFilter(f.id)}
                className={`chip text-xs${feedFilter === f.id ? ' on' : ''}`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {feedItems.length === 0 ? (
              <p className="text-xs muted py-4">No recorded events for this filter yet.</p>
            ) : (
              feedItems.map((ev) => (
                <div key={ev.id} className="card space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {ev.lead_id ? (
                        <button
                          type="button"
                          onClick={() => onInspectCustomer(ev.lead_id!)}
                          className="link-u text-left"
                        >
                          {ev.customer_name}
                        </button>
                      ) : (
                        ev.customer_name
                      )}
                    </span>
                    <span className="muted">{fmtTime(ev.created_at)}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="pill glacier">{ev.channel.toUpperCase()}</span>
                    <span className="muted">{ev.event_type.replace(/_/g, ' ')}</span>
                  </div>
                  {ev.summary && <p className="text-[var(--ink-2)]">{ev.summary}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Business & Customer Analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[var(--sun)]" aria-hidden="true" />
                Booking Value &amp; Conversion Summary
              </h3>
              <p className="text-xs muted">Verified figures from live bookings, holds, and customer enquiries.</p>
            </div>
            <button type="button" onClick={() => onNavigateTab('analytics')} className="link-u text-xs font-semibold">
              Open Growth &amp; Profit →
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="card">
              <div className="text-xs muted">Confirmed Booking Value</div>
              <div className="text-xl font-bold mt-1" style={{ color: 'var(--ok)' }}>
                ₹{confirmedRev.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="card">
              <div className="text-xs muted">Oki-Attributed Value</div>
              <div className="text-xl font-bold mt-1">
                ₹{aiRev.toLocaleString('en-IN')}
              </div>
              <div className="text-[11px] muted">
                {state.customers_summary?.ai_attributed_bookings ?? 0} attributed booking(s)
              </div>
            </div>
            <div className="card">
              <div className="text-xs muted">Pending Hold Value</div>
              <div className="text-xl font-bold mt-1" style={{ color: 'var(--sun-ink)' }}>
                ₹{(promiseBoard?.revenue.unconfirmed_hold_value_inr ?? 0).toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          {funnel && (
            <div className="space-y-2 pt-2 border-t border-[var(--line)]">
              <div className="flex justify-between text-xs">
                <span className="font-semibold">Enquiry → Hold/Booking Conversion</span>
                <strong>{funnel.conversion_rate_pct}%</strong>
              </div>
              {[
                { label: 'Captured Customers', val: funnel.captured_leads, max: Math.max(1, funnel.captured_leads) },
                { label: '15-Min Holds Created', val: funnel.holds_created, max: Math.max(1, funnel.captured_leads) },
                { label: 'Confirmed Bookings', val: funnel.converted_bookings, max: Math.max(1, funnel.captured_leads) },
              ].map((step) => (
                <div key={step.label} className="space-y-1">
                  <div className="flex justify-between text-xs muted">
                    <span>{step.label}</span>
                    <strong>{step.val}</strong>
                  </div>
                  <div className="seatbar" aria-hidden="true">
                    <i style={{ width: `${Math.min(100, Math.round((step.val / step.max) * 100))}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel space-y-4">
          <div>
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Users className="w-4 h-4 text-[var(--sun)]" aria-hidden="true" />
              Customer &amp; Capacity Insights
            </h3>
            <p className="text-xs muted">Customer retention and seat utilization across {totalSeats} total seats.</p>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="card">
              <div className="text-xs muted">Total Customers</div>
              <div className="text-xl font-bold mt-1">{state.customers_summary?.total_customers ?? state.metrics.total_enquiries}</div>
            </div>
            <div className="card">
              <div className="text-xs muted">Repeat Guests</div>
              <div className="text-xl font-bold mt-1">{state.customers_summary?.repeat_customers ?? 0}</div>
            </div>
            <div className="card">
              <div className="text-xs muted">Overall Occupancy</div>
              <div className="text-xl font-bold mt-1">{state.metrics.seats_filled_pct}%</div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[var(--line)]">
            <div className="text-xs font-semibold">Top Customers by Booking Activity</div>
            {(state.customers_summary?.customers || []).slice(0, 4).map((c) => (
              <div key={c.lead_id} className="flex items-center justify-between text-xs py-1 border-b border-[var(--line-2)]">
                <button type="button" onClick={() => onInspectCustomer(c.lead_id)} className="link-u font-semibold text-left">
                  {c.name}
                </button>
                <span className="muted">
                  {c.bookings_count} booking(s) · ₹{c.total_spend_inr.toLocaleString('en-IN')}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <OkiPerformanceOverview
        state={state}
        onNavigateTab={onNavigateTab}
        onInspectCustomer={onInspectCustomer}
      />
    </div>
  );
}

export function OkiPerformanceOverview({
  state,
  onNavigateTab,
  onInspectCustomer,
}: {
  state: DashboardState;
  onNavigateTab: (tab: ExtendedCommandTab) => void;
  onInspectCustomer: (leadId: string) => void;
}) {
  const feed = state.live_activity_feed || [];
  const webInteractions = feed.filter((e) => e.channel === 'chat').length;
  const voiceInteractions = feed.filter((e) => e.channel === 'voice').length;
  const whatsappInteractions = feed.filter((e) => e.channel === 'whatsapp').length;
  const pendingQuestions = (state.knowledge_gaps || []).filter((g) => g.status === 'PENDING').length;
  const unsupportedClaims = (state.claim_evidence || []).filter((c) => c.verification_status !== 'VERIFIED').length;
  const recentOkiEvents = feed.filter((e) => e.channel === 'chat' || e.channel === 'voice' || e.channel === 'whatsapp').slice(0, 5);

  return (
    <div className="panel space-y-4" data-testid="oki-performance-overview">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold">Oki — Your AI Travel Companion · Performance</h3>
          <p className="text-xs muted">
            Verified enquiry handling, channel breakdown, Oki-attributed bookings, and escalations needing human review.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onNavigateTab('gaps')} className="btn ghost sm">
            Teach Oki ({pendingQuestions})
          </button>
          <button type="button" onClick={() => onNavigateTab('claims')} className="btn ghost sm">
            AI Fact Check
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="card">
          <div className="text-xs muted">Handled by Oki</div>
          <div className="text-xl font-bold mt-1" style={{ color: 'var(--ok)' }}>
            {state.metrics.auto_handled}
          </div>
          <div className="text-[11px] muted">Auto-handled interactions</div>
        </div>
        <div className="card">
          <div className="text-xs muted">By Channel (Recent)</div>
          <div className="text-sm font-semibold mt-1.5">
            Web {webInteractions} · Voice {voiceInteractions} · WA {whatsappInteractions}
          </div>
          <div className="text-[11px] muted">From live activity feed</div>
        </div>
        <div className="card">
          <div className="text-xs muted">Oki-Attributed Bookings</div>
          <div className="text-xl font-bold mt-1">
            {state.customers_summary?.ai_attributed_bookings ?? 0}
          </div>
          <div className="text-[11px] muted">Booking-level attribution</div>
        </div>
        <div className="card">
          <div className="text-xs muted">Attributed Booking Value</div>
          <div className="text-xl font-bold mt-1" style={{ color: 'var(--ok)' }}>
            ₹{(state.customers_summary?.ai_attributed_revenue_inr ?? 0).toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] muted">Verified attributed only</div>
        </div>
        <div className="card">
          <div className="text-xs muted">Unanswered Questions</div>
          <div className="text-xl font-bold mt-1" style={{ color: pendingQuestions > 0 ? 'var(--sun-ink)' : 'var(--ok)' }}>
            {pendingQuestions}
          </div>
          <div className="text-[11px] muted">Awaiting owner rule</div>
        </div>
        <div className="card">
          <div className="text-xs muted">Escalations / Fact Flags</div>
          <div className="text-xl font-bold mt-1" style={{ color: state.metrics.needs_owner_call > 0 ? 'var(--bad)' : 'var(--ink)' }}>
            {state.metrics.needs_owner_call} / {unsupportedClaims}
          </div>
          <div className="text-[11px] muted">Callbacks / flagged claims</div>
        </div>
      </div>

      {recentOkiEvents.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-[var(--line)]">
          <div className="text-xs font-semibold">Recent Oki Conversations</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {recentOkiEvents.map((ev) => (
              <div key={ev.id} className="p-2.5 rounded-xl border border-[var(--line-2)] text-xs flex items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="pill glacier">{ev.channel.toUpperCase()}</span>
                    {ev.lead_id ? (
                      <button
                        type="button"
                        onClick={() => onInspectCustomer(ev.lead_id!)}
                        className="link-u font-semibold text-left"
                      >
                        {ev.customer_name || ev.lead_id}
                      </button>
                    ) : (
                      <span className="font-semibold">{ev.customer_name || 'Guest'}</span>
                    )}
                  </div>
                  {ev.summary && <p className="text-[var(--ink-2)]">{ev.summary}</p>}
                </div>
                <span className="muted shrink-0">{fmtTime(ev.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function BookingsDirectoryTab({
  state,
  onInspectCustomer,
  onInspectTrip,
}: {
  state: DashboardState;
  onInspectCustomer: (leadId: string) => void;
  onInspectTrip: (slot: SlotItem) => void;
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'CONFIRMED' | 'RESCHEDULED' | 'CANCELLED' | 'SATURDAY' | 'SUNDAY'>('ALL');

  const bookings: DashboardBookingItem[] = useMemo(() => {
    const raw = state.all_bookings || state.bookings || [];
    return raw.filter((b) => {
      const st = (b.status || '').toUpperCase();
      const day = (b.day_label || b.slot_label || '').toLowerCase();
      if (statusFilter === 'CONFIRMED' && st !== 'CONFIRMED') return false;
      if (statusFilter === 'RESCHEDULED' && st !== 'RESCHEDULED') return false;
      if (statusFilter === 'CANCELLED' && !st.includes('CANCEL')) return false;
      if (statusFilter === 'SATURDAY' && !day.includes('sat')) return false;
      if (statusFilter === 'SUNDAY' && !day.includes('sun')) return false;

      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        b.booking_id.toLowerCase().includes(q) ||
        (b.customer_name || '').toLowerCase().includes(q) ||
        (b.customer_phone || '').toLowerCase().includes(q) ||
        (b.slot_label || b.slot_id).toLowerCase().includes(q)
      );
    });
  }, [state.all_bookings, state.bookings, search, statusFilter]);

  return (
    <div className="panel space-y-4" data-testid="bookings-directory-tab">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[22px] font-semibold">Central Bookings Directory ({bookings.length})</h3>
          <p className="text-sm muted">Search by booking ID, guest name, or phone, and click any guest or trip to open details.</p>
        </div>
        <input
          type="search"
          aria-label="Filter bookings"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search BK_..., guest name, or +91 phone…"
          className="px-3.5 py-2 rounded-full border border-[var(--line)] text-xs min-w-[240px]"
          style={{ background: 'var(--paper)' }}
        />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'ALL', label: 'All Bookings' },
            { id: 'SATURDAY', label: 'Today (Saturday)' },
            { id: 'SUNDAY', label: 'Upcoming (Sunday)' },
            { id: 'CONFIRMED', label: 'Confirmed' },
            { id: 'RESCHEDULED', label: 'Rescheduled' },
            { id: 'CANCELLED', label: 'Cancelled' },
          ] as const
        ).map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setStatusFilter(f.id)}
            className={`chip text-xs${statusFilter === f.id ? ' on' : ''}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {bookings.length === 0 ? (
        <div className="empty">No bookings match the selected filter or search query.</div>
      ) : (
        <table className="dep">
          <thead>
            <tr>
              <th>Booking &amp; Guest</th>
              <th>Trip</th>
              <th>Guests</th>
              <th>Amount</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {bookings.map((bk) => {
              const slotObj = state.slots.find((s) => s.slot_id === bk.slot_id);
              const isCancelled = bk.status.toUpperCase().includes('CANCEL');
              return (
                <tr key={bk.booking_id}>
                  <td data-l="Booking & Guest">
                    <strong>{bk.booking_id}</strong>
                    <div className="text-xs">
                      <button
                        type="button"
                        onClick={() => onInspectCustomer(bk.lead_id)}
                        className="link-u font-semibold"
                      >
                        {bk.customer_name || bk.lead_id}
                      </button>{' '}
                      <span className="muted">· {bk.customer_phone || '—'}</span>
                    </div>
                  </td>
                  <td data-l="Trip">
                    {slotObj ? (
                      <button type="button" onClick={() => onInspectTrip(slotObj)} className="link-u text-left">
                        {bk.slot_label || bk.slot_id}
                      </button>
                    ) : (
                      <span>{bk.slot_label || bk.slot_id}</span>
                    )}
                    {bk.attributed_to_ai && <div className="text-[11px] muted">Booked via AI Receptionist</div>}
                  </td>
                  <td data-l="Guests" className="font-semibold">{bk.seats}</td>
                  <td data-l="Amount" className="font-semibold">₹{bk.total_price.toLocaleString('en-IN')}</td>
                  <td data-l="Status">
                    <span
                      className={`pill ${isCancelled ? 'full' : 'ok'}`}
                      style={isCancelled ? { background: '#f8dcd5', color: 'var(--bad)' } : undefined}
                    >
                      {bk.status}
                    </span>
                  </td>
                  <td data-l="Actions" className="act" style={{ textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        onClick={() => onInspectCustomer(bk.lead_id)}
                        className="btn ghost sm"
                      >
                        Guest Profile
                      </button>
                      {bk.customer_phone && (
                        <a
                          href={buildWhatsAppUrl(
                            `Hi ${bk.customer_name || 'there'}, sharing an update on your OkGhumo booking ${bk.booking_id} (${bk.slot_label || bk.slot_id}).`,
                            bk.customer_phone
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn wa sm"
                        >
                          <WhatsAppIcon className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function VoiceAndWhatsAppTab({
  state,
  rescueLedger,
  onInspectCustomer,
  onOpenSupportChat,
}: {
  state: DashboardState;
  rescueLedger: RescueLedgerResponse | null;
  onInspectCustomer: (leadId: string) => void;
  onOpenSupportChat: () => void;
}) {
  const voice = state.channels_overview?.voice;
  const wa = state.channels_overview?.whatsapp;
  const voiceSessions = voice?.recent_sessions || [];
  const waMessages = wa?.recent_messages || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6" data-testid="channels-overview-tab">
      {/* Voice Assistant Status */}
      <div className="panel space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Mic className="w-4 h-4 text-[var(--sun)]" aria-hidden="true" />
              Voice Assistant ({voice?.provider || 'VAPI'})
            </h3>
            <p className="text-xs muted">Vapi readiness and recent consented voice calls.</p>
          </div>
          <span className={`pill ${voice?.mode === 'LIVE' ? 'ok' : 'low'}`}>{voice?.mode || 'NOT_CONFIGURED'}</span>
        </div>

        <div className="card text-xs">
          <div className="muted">Web voice</div>
          <strong className="block mt-1">{voice?.vapi_configured ? 'Configured' : 'Not configured'}</strong>
        </div>
        {!!voice?.recent_calls?.length && (
          <div className="space-y-2">
            <h4 className="text-xs font-semibold">Recent voice calls</h4>
            {voice.recent_calls.slice(0, 5).map((call) => (
              <div key={String(call.call_id)} className="card text-xs">
                <strong>{String(call.status || 'Unknown')}</strong>
                <span className="muted ml-2">{String(call.call_id)}</span>
                {typeof call.ended_reason === 'string' && <p className="muted mt-1">{call.ended_reason}</p>}
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2 pt-2 border-t border-[var(--line)]">
          <div className="text-xs font-semibold uppercase tracking-[0.08em] muted">
            Recent Voice Sessions ({voiceSessions.length})
          </div>
          {voiceSessions.length === 0 ? (
            <p className="text-xs muted">No voice sessions recorded yet today.</p>
          ) : (
            voiceSessions.slice(0, 8).map((vs, i) => {
              const sid = String(vs.session_id || i);
              const lid = vs.lead_id ? String(vs.lead_id) : '';
              return (
                <div key={sid} className="card flex items-center justify-between gap-2 text-xs">
                  <div>
                    <strong>{String(vs.customer_name || 'Voice Caller')}</strong> · <span className="muted">{sid}</span>
                    <div className="muted">
                      Language: {String(vs.consent_lang || 'hinglish')} · Recording Consent: {vs.consent_voice_recorded ? 'Granted' : 'No'}
                    </div>
                  </div>
                  {lid && (
                    <button type="button" onClick={() => onInspectCustomer(lid)} className="btn ghost sm">
                      Inspect
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* WhatsApp Operations */}
      <div className="panel space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <WhatsAppIcon className="w-4 h-4 text-[#1f7a4c]" />
              WhatsApp Operations ({wa?.provider || 'SIMULATED'})
            </h3>
            <p className="text-xs muted">Inbound enquiries, DNC-safe outbound notifications, and delivery health.</p>
          </div>
          <span className={`pill ${wa?.mode === 'LIVE' ? 'ok' : 'low'}`}>{wa?.mode || 'SIMULATED'}</span>
        </div>

        <div className="grid grid-cols-3 gap-3 text-xs">
          <div className="card">
            <div className="muted">Desk Number</div>
            <strong className="block mt-1">{wa?.business_number || '—'}</strong>
          </div>
          <div className="card">
            <div className="muted">Rescue Alerts Sent</div>
            <strong className="block mt-1">{rescueLedger?.metrics.total_affected_bookings ?? 0}</strong>
          </div>
          <div className="card">
            <div className="muted">Failed Deliveries</div>
            <strong className="block mt-1" style={{ color: (rescueLedger?.metrics.delivery_failed_count ?? 0) > 0 ? 'var(--bad)' : 'var(--ok)' }}>
              {rescueLedger?.metrics.delivery_failed_count ?? 0}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onOpenSupportChat} className="btn ghost sm">
            Open Live Web Chat Desk <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-2 pt-2 border-t border-[var(--line)]">
          <div className="text-xs font-semibold uppercase tracking-[0.08em] muted">
            Recent WhatsApp Activity ({waMessages.length})
          </div>
          {waMessages.length === 0 ? (
            <p className="text-xs muted">No WhatsApp messages logged in this session yet.</p>
          ) : (
            waMessages.slice(0, 8).map((wm, i) => {
              const mid = String(wm.message_id || i);
              const lid = wm.lead_id ? String(wm.lead_id) : '';
              return (
                <div key={mid} className="card space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <strong>{String(wm.direction || 'MESSAGE').toUpperCase()} · {String(wm.phone || wm.to_phone || wm.from_phone || '')}</strong>
                    <span className="pill ok">{String(wm.status || 'LOGGED')}</span>
                  </div>
                  <p className="text-[var(--ink-2)]">{String(wm.text || wm.reply || '').slice(0, 140)}</p>
                  {lid && (
                    <button type="button" onClick={() => onInspectCustomer(lid)} className="link-u font-semibold">
                      Open Guest Timeline →
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export function UniversalSlideOverDrawer({
  selectedLead,
  selectedTrip,
  state,
  onClose,
  onPreviewCancel,
  onCancelRescue,
  onOpenRosterForSlot,
  onInspectCustomer,
}: {
  selectedLead: Record<string, unknown> | null;
  selectedTrip: SlotItem | null;
  state: DashboardState | null;
  onClose: () => void;
  onPreviewCancel: (slotId: string) => void;
  onCancelRescue: (slotId: string) => void;
  onOpenRosterForSlot: (slotId: string) => void;
  onInspectCustomer: (leadId: string) => void;
}) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const isOpen = Boolean(selectedLead || selectedTrip);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => closeBtnRef.current?.focus(), 0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      document.documentElement.style.overflow = prevOverflow;
      previousFocusRef.current?.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const slotLabelById = new Map((state?.slots || []).map((s) => [s.slot_id, s.label]));
  const tripBookings = selectedTrip
    ? (state?.all_bookings || state?.bookings || []).filter((b) => b.slot_id === selectedTrip.slot_id)
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ background: 'rgba(29, 36, 48, 0.38)' }}
      role="dialog"
      aria-modal="true"
      aria-label={selectedTrip ? `Trip details: ${selectedTrip.label}` : 'Customer details'}
      onClick={onClose}
      data-testid="slide-over-drawer"
    >
      <div
        className="w-full max-w-lg h-full overflow-y-auto p-6 space-y-5"
        style={{ background: 'var(--paper)', borderLeft: '1px solid var(--line)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] pb-3">
          <div>
            <span className="eyebrow">{selectedTrip ? 'Trip Control Drawer' : 'Customer Profile & Timeline'}</span>
            <h3 className="text-xl font-semibold mt-1">
              {selectedTrip
                ? selectedTrip.label
                : String((selectedLead?.lead as Record<string, unknown>)?.name || 'Guest Details')}
            </h3>
          </div>
          <button ref={closeBtnRef} type="button" onClick={onClose} className="btn ghost sm" aria-label="Close panel">
            <X className="w-4 h-4" /> Close
          </button>
        </div>

        {selectedTrip && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2.5 text-xs">
              <div className="card">
                <div className="muted">Confirmed</div>
                <strong className="text-lg">{selectedTrip.confirmed_seats}/{selectedTrip.capacity}</strong>
              </div>
              <div className="card">
                <div className="muted">Held (15m)</div>
                <strong className="text-lg">{selectedTrip.held_seats}</strong>
              </div>
              <div className="card">
                <div className="muted">Free Seats</div>
                <strong className="text-lg">{selectedTrip.available}</strong>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-[0.08em] muted">Contextual Actions</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onOpenRosterForSlot(selectedTrip.slot_id);
                    onClose();
                  }}
                  className="btn sm"
                >
                  Open Check-In Roster
                </button>
                {selectedTrip.status === 'OPEN' && selectedTrip.confirmed_seats > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onPreviewCancel(selectedTrip.slot_id);
                        onClose();
                      }}
                      className="btn ghost sm"
                    >
                      Preview Cancel Plan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onCancelRescue(selectedTrip.slot_id);
                        onClose();
                      }}
                      className="btn sun sm"
                    >
                      Cancel Trip &amp; Rescue Guests
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-[var(--line)]">
              <div className="text-xs font-semibold uppercase tracking-[0.08em] muted">
                Bookings on This Trip ({tripBookings.length})
              </div>
              {tripBookings.length === 0 ? (
                <p className="text-xs muted">No bookings recorded for this trip yet.</p>
              ) : (
                tripBookings.map((b) => (
                  <div key={b.booking_id} className="card flex items-center justify-between gap-2 text-xs">
                    <div>
                      <strong>{b.customer_name || b.lead_id}</strong> ({b.seats} seats)
                      <div className="muted">{b.booking_id} · ₹{b.total_price.toLocaleString('en-IN')}</div>
                    </div>
                    <button type="button" onClick={() => onInspectCustomer(b.lead_id)} className="btn ghost sm">
                      View Guest
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {selectedLead && !selectedTrip && (() => {
          const lead = (selectedLead.lead || {}) as Record<string, unknown>;
          const holds = (selectedLead.active_holds || []) as Array<Record<string, unknown>>;
          const bks = (selectedLead.bookings || []) as Array<Record<string, unknown>>;
          const timeline = (selectedLead.timeline || []) as Array<Record<string, unknown>>;
          const phone = String(lead.phone || '');
          return (
            <div className="space-y-4 text-xs">
              <div className="card space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <strong>{phone}</strong>
                  {Boolean(lead.do_not_call) && (
                    <span className="pill" style={{ background: '#f8dcd5', color: 'var(--bad)' }}>
                      <PhoneOff className="w-3 h-3 inline mr-1" /> Do Not Call (WhatsApp Only)
                    </span>
                  )}
                </div>
                <div className="muted">Preferred Language: {String(lead.preferred_lang || 'english')}</div>
                {Boolean(lead.rolling_profile) && <p className="text-[var(--ink-2)]">{String(lead.rolling_profile)}</p>}
                {phone && (
                  <div className="pt-1">
                    <a
                      href={buildWhatsAppUrl(`Hi ${String(lead.name || 'there')}, following up from Ganga Rapids Adventure Co.`, phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn wa sm"
                    >
                      <WhatsAppIcon className="w-3.5 h-3.5" /> Message on WhatsApp
                    </a>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="font-semibold uppercase tracking-[0.08em] muted">Bookings ({bks.length}) &amp; Holds ({holds.length})</div>
                {bks.map((b, i) => (
                  <div key={String(b.booking_id || i)} className="card flex justify-between">
                    <span><strong>{String(b.booking_id)}</strong> · {slotLabelById.get(String(b.slot_id)) || String(b.slot_id)} ({String(b.seats)} seats)</span>
                    <span className="pill ok">{String(b.status)}</span>
                  </div>
                ))}
                {holds.map((h, i) => (
                  <div key={String(h.hold_id || i)} className="card flex justify-between">
                    <span><strong>{String(h.hold_id)}</strong> · {slotLabelById.get(String(h.slot_id)) || String(h.slot_id)} ({String(h.seats)} seats)</span>
                    <span className="pill low">{String(h.status)}</span>
                  </div>
                ))}
                {bks.length === 0 && holds.length === 0 && <p className="muted">No bookings or holds yet.</p>}
              </div>

              <div className="space-y-1.5 pt-2 border-t border-[var(--line)]">
                <div className="font-semibold uppercase tracking-[0.08em] muted">Interaction Timeline ({timeline.length})</div>
                <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                  {timeline.length === 0 ? (
                    <p className="muted">No recorded messages yet.</p>
                  ) : (
                    timeline.map((ev, i) => (
                      <div key={String(ev.event_id || i)} className="card space-y-1">
                        <div className="flex justify-between muted">
                          <strong>{String(ev.actor || 'system').toUpperCase()} · {String(ev.channel || '')}</strong>
                          <span>{fmtTime(ev.created_at ? String(ev.created_at) : undefined)}</span>
                        </div>
                        <p className="text-[var(--ink-2)]">{String(ev.content || '')}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
