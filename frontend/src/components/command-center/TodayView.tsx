import { ArrowRight, Calendar, Clock, Phone, ShieldAlert, Users } from 'lucide-react';
import type { DashboardState, PromiseBoardResponse, RescueLedgerResponse, RiverRosterItem } from '../../api';
import { CC_TEXT, type Lang, type PrimarySection } from '../../i18n/commandCenterI18n';
import StatusBadge, { type StatusTone } from './StatusBadge';

interface TodayViewProps {
  lang: Lang;
  state: DashboardState;
  promiseBoard: PromiseBoardResponse | null;
  rescueLedger: RescueLedgerResponse | null;
  rosterItems: RiverRosterItem[];
  onNavigate: (section: PrimarySection) => void;
}

function getGreeting(lang: Lang): string {
  const hour = new Date().getHours();
  const g = CC_TEXT[lang].greetings;
  if (hour < 12) return g.morning;
  if (hour < 17) return g.afternoon;
  return g.evening;
}

function formatTodayDate(lang: Lang): string {
  try {
    return new Date().toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
  } catch {
    return 'Saturday, 5 December';
  }
}

function formatUpdatedTime(iso?: string | null): string {
  if (!iso) return 'Just now';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Just now';
  }
}

export default function TodayView({
  lang,
  state,
  promiseBoard,
  rescueLedger,
  rosterItems,
  onNavigate,
}: TodayViewProps) {
  const t = CC_TEXT[lang];
  const riverStatus = state.operator?.river_status || 'OPEN';
  const riverTone: StatusTone =
    riverStatus === 'MONSOON_CLOSED'
      ? 'red'
      : riverStatus === 'WARNING_HOLD'
      ? 'yellow'
      : 'green';
  const riverLabel =
    riverStatus === 'MONSOON_CLOSED'
      ? t.riverStatus.closed
      : riverStatus === 'WARNING_HOLD'
      ? t.riverStatus.warning
      : t.riverStatus.open;

  const todaysTrips = state.slots.length;
  const confirmedGuests = state.slots.reduce((sum, s) => sum + Number(s.confirmed_seats || 0), 0);
  const availableSeats = state.slots.reduce((sum, s) => sum + Number(s.available || 0), 0);

  const pendingCallbacks = promiseBoard?.pending_callbacks || [];
  const pendingSafety = rosterItems.filter((p) => p.eligibility_status === 'PENDING_REVIEW');
  const pendingRescue = (rescueLedger?.cases || []).filter(
    (c) => c.status !== 'REBOOKED' && c.status !== 'RESOLVED'
  );
  const weatherWarningSlots =
    riverStatus !== 'OPEN' ? state.slots.filter((s) => s.status !== 'CANCELLED') : [];

  const attentionItems: Array<{
    id: string;
    tone: StatusTone;
    priorityLabel: string;
    title: string;
    detail: string;
    actionLabel: string;
    actionHref?: string;
    targetSection?: PrimarySection;
  }> = [];

  for (const cb of pendingCallbacks.slice(0, 4)) {
    attentionItems.push({
      id: `cb_${cb.id}`,
      tone: 'yellow',
      priorityLabel: t.attention.attention,
      title: `${t.attention.callbackPrefix}: ${cb.customer_name}`,
      detail: `${cb.activity} · ${cb.reason}`,
      actionLabel: t.attention.callCustomer,
      actionHref: cb.phone ? `tel:${cb.phone}` : undefined,
      targetSection: cb.phone ? undefined : 'customers',
    });
  }

  for (const p of pendingSafety.slice(0, 3)) {
    attentionItems.push({
      id: `saf_${p.participant_id}`,
      tone: 'yellow',
      priorityLabel: t.attention.urgent,
      title: `${t.attention.safetyPrefix}: ${p.name}`,
      detail: `${p.batch_label} · ${p.safety_reason || 'Review required'}`,
      actionLabel: t.attention.reviewSafety,
      targetSection: 'safety',
    });
  }

  if (weatherWarningSlots.length > 0) {
    attentionItems.push({
      id: 'weather_warn',
      tone: riverStatus === 'MONSOON_CLOSED' ? 'red' : 'yellow',
      priorityLabel: t.attention.urgent,
      title: `${t.attention.weatherPrefix} (${weatherWarningSlots.length} batches)`,
      detail: `${weatherWarningSlots.map((s) => s.label).slice(0, 3).join(', ')}`,
      actionLabel: t.attention.reviewChanges,
      targetSection: 'changes',
    });
  }

  for (const r of pendingRescue.slice(0, 3)) {
    attentionItems.push({
      id: `res_${r.rescue_id}`,
      tone: 'red',
      priorityLabel: t.attention.urgent,
      title: `${t.attention.rescuePrefix}: ${r.customer_name}`,
      detail: `${r.source_slot_label} · ${r.seats} guests`,
      actionLabel: t.attention.reviewChanges,
      targetSection: 'changes',
    });
  }

  const needsAttentionCount =
    pendingCallbacks.length +
    pendingSafety.length +
    pendingRescue.length +
    (riverStatus !== 'OPEN' ? 1 : 0);

  return (
    <div className="space-y-8" data-testid="cc-today-view">
      {/* Top Section: Greeting, Business Name, Date, River Status */}
      <section className="bg-white rounded-2xl border border-[#e2e6ea] p-6 sm:p-7 flex flex-col md:flex-row md:items-center md:justify-between gap-5">
        <div className="space-y-1.5">
          <h1 className="text-[24px] sm:text-[28px] font-bold text-[#1a1d21] leading-snug">
            {getGreeting(lang)}, {t.greetings.welcomeTo} {state.operator?.name || 'Ganga Rapids'}
          </h1>
          <p className="text-[17px] text-[#495057] flex items-center gap-2">
            <Calendar className="w-5 h-5 text-[#14643a]" aria-hidden="true" />
            <span>{formatTodayDate(lang)}</span>
          </p>
        </div>

        <div className="flex flex-col sm:items-end gap-2">
          <div className="text-[14px] font-semibold uppercase tracking-wide text-[#5c6470]">
            {t.riverStatus.label}
          </div>
          <StatusBadge tone={riverTone} label={riverLabel} />
          <div className="text-[14px] text-[#5c6470]">
            {t.riverStatus.updatedAt}: {formatUpdatedTime(state.operator?.river_status_updated_at)}
          </div>
        </div>
      </section>

      {/* Daily Overview Cards: Only 4 Important Metrics */}
      <section aria-label="Daily overview" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-2">
          <div className="text-[16px] font-semibold text-[#495057]">{t.metrics.todaysTrips}</div>
          <div className="text-[34px] font-bold text-[#1a1d21] leading-none">{todaysTrips}</div>
          <div className="text-[15px] text-[#5c6470]">{t.metrics.todaysTripsSub}</div>
        </div>

        <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-2">
          <div className="text-[16px] font-semibold text-[#495057]">{t.metrics.confirmedGuests}</div>
          <div className="text-[34px] font-bold text-[#14643a] leading-none">{confirmedGuests}</div>
          <div className="text-[15px] text-[#5c6470]">{t.metrics.confirmedGuestsSub}</div>
        </div>

        <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-2">
          <div className="text-[16px] font-semibold text-[#495057]">{t.metrics.availableSeats}</div>
          <div className="text-[34px] font-bold text-[#1a1d21] leading-none">{availableSeats}</div>
          <div className="text-[15px] text-[#5c6470]">{t.metrics.availableSeatsSub}</div>
        </div>

        <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-2">
          <div className="text-[16px] font-semibold text-[#495057]">{t.metrics.needsAttention}</div>
          <div
            className={`text-[34px] font-bold leading-none ${
              needsAttentionCount > 0 ? 'text-[#a61d14]' : 'text-[#14643a]'
            }`}
          >
            {needsAttentionCount}
          </div>
          <div className="text-[15px] text-[#5c6470]">{t.metrics.needsAttentionSub}</div>
        </div>
      </section>

      {/* Needs Your Attention Section */}
      <section className="space-y-4">
        <div>
          <h2 className="text-[22px] sm:text-[24px] font-bold text-[#1a1d21]">{t.attention.title}</h2>
          <p className="text-[16px] text-[#5c6470]">{t.attention.subtitle}</p>
        </div>

        {attentionItems.length === 0 ? (
          <div className="bg-[#e8f6ee] border border-[#b7e2c8] text-[#14643a] rounded-2xl p-6 text-[17px] font-semibold">
            {t.attention.allClear}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {attentionItems.map((item) => (
              <div
                key={item.id}
                className="bg-white rounded-2xl border border-[#e2e6ea] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <StatusBadge tone={item.tone} label={item.priorityLabel} />
                  <h3 className="text-[19px] font-bold text-[#1a1d21]">{item.title}</h3>
                  <p className="text-[16px] text-[#495057]">{item.detail}</p>
                </div>

                <div>
                  {item.actionHref ? (
                    <a
                      href={item.actionHref}
                      className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#14643a] hover:bg-[#0f4f2d] text-white text-[16px] font-semibold"
                    >
                      <Phone className="w-5 h-5" aria-hidden="true" />
                      <span>{item.actionLabel}</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => item.targetSection && onNavigate(item.targetSection)}
                      className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#14643a] hover:bg-[#0f4f2d] text-white text-[16px] font-semibold cursor-pointer"
                    >
                      <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                      <span>{item.actionLabel}</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Today's Schedule (Chronological Simple Cards) */}
      <section className="space-y-4">
        <div>
          <h2 className="text-[22px] sm:text-[24px] font-bold text-[#1a1d21]">{t.schedule.title}</h2>
          <p className="text-[16px] text-[#5c6470]">{t.schedule.subtitle}</p>
        </div>

        {state.slots.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 text-[16px] text-[#5c6470]">
            {t.schedule.empty}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {state.slots.map((slot) => {
              const isWeatherWarning = riverStatus !== 'OPEN' && slot.status !== 'CANCELLED';
              const isClosed = slot.status === 'CANCELLED';
              const isFull = slot.available <= 0;

              const badgeTone: StatusTone = isClosed
                ? 'red'
                : isWeatherWarning
                ? 'yellow'
                : isFull
                ? 'grey'
                : 'green';
              const badgeLabel = isClosed
                ? t.schedule.closed
                : isWeatherWarning
                ? t.schedule.weatherReview
                : isFull
                ? t.schedule.fullyBooked
                : t.schedule.open;

              return (
                <div
                  key={slot.slot_id}
                  className="bg-white rounded-2xl border border-[#e2e6ea] p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 text-[17px] font-bold text-[#1a1d21]">
                      <Clock className="w-5 h-5 text-[#14643a] shrink-0" aria-hidden="true" />
                      <span>{slot.label}</span>
                    </div>
                    <StatusBadge tone={badgeTone} label={badgeLabel} />
                  </div>

                  <div className="text-[18px] font-bold text-[#1a1d21]">
                    {slot.activity_name || slot.activity_id}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-[16px] text-[#495057]">
                    <span className="inline-flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-[#5c6470]" aria-hidden="true" />
                      <strong>{slot.confirmed_seats}</strong> {t.schedule.confirmedGuests}
                    </span>
                    <span>
                      <strong>{slot.available}</strong> {t.schedule.seatsRemaining}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
