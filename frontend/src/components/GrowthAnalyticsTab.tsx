import { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, Download, Plus, Trash2, TrendingUp } from 'lucide-react';
import {
  api,
  type AnalyticsSummaryResponse,
  type DashboardState,
  type ExpenseItem,
  type SlotItem,
} from '../api';
import type { ExtendedCommandTab } from './CommandCenterModules';

const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'this_month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'custom', label: 'Custom' },
] as const;

const CHANNEL_LABELS: Record<string, string> = {
  web_chat: 'Website Chat (Oki)',
  voice: 'Voice Assistant (Oki)',
  whatsapp: 'WhatsApp',
  operator: 'Operator Assisted',
  unattributed: 'Unattributed / Direct',
};

export default function GrowthAnalyticsTab({
  token,
  state,
  onNavigateTab,
  onInspectTrip,
  onError,
}: {
  token: string;
  state: DashboardState;
  onNavigateTab: (tab: ExtendedCommandTab) => void;
  onInspectTrip: (slot: SlotItem) => void;
  onError: (msg: string) => void;
}) {
  const [preset, setPreset] = useState<'today' | '7d' | '30d' | 'this_month' | 'last_month' | 'custom'>('7d');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [activityFilter, setActivityFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');

  const [analytics, setAnalytics] = useState<AnalyticsSummaryResponse | null>(null);
  const [expenses, setExpenses] = useState<ExpenseItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [showTableView, setShowTableView] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState<AnalyticsSummaryResponse['revenue_trend'][number] | null>(null);
  const [selectedActivity, setSelectedActivity] = useState<AnalyticsSummaryResponse['activity_performance'][number] | null>(null);

  // Expense form state
  const [expCategory, setExpCategory] = useState('guide_instructor');
  const [expAmount, setExpAmount] = useState('');
  const [expActivity, setExpActivity] = useState('ACT_RAFTING_16KM');
  const [expDate, setExpDate] = useState(() =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  );
  const [expDesc, setExpDesc] = useState('');
  const [expType, setExpType] = useState<'fixed' | 'variable'>('fixed');
  const [expPerPax, setExpPerPax] = useState(false);
  const [savingExp, setSavingExp] = useState(false);
  const requestIdRef = useRef(0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const loadAnalytics = useCallback(async () => {
    if (!token) return;
    if (preset === 'custom' && (!customStart || !customEnd)) return;
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const [sumRes, expRes] = await Promise.all([
        api.analyticsSummary(token, {
          preset,
          start_date: preset === 'custom' ? customStart : undefined,
          end_date: preset === 'custom' ? customEnd : undefined,
          granularity,
          activity_id: activityFilter || undefined,
          channel: channelFilter || undefined,
        }),
        api.listExpenses(token),
      ]);
      if (reqId !== requestIdRef.current) return;
      setAnalytics(sumRes);
      setExpenses(expRes.expenses || []);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      onErrorRef.current(err instanceof Error ? err.message : 'Unable to load analytics.');
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [token, preset, customStart, customEnd, granularity, activityFilter, channelFilter]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(expAmount);
    if (!amt || amt <= 0 || !expDesc.trim()) {
      onError('Please enter a positive INR amount and short description.');
      return;
    }
    setSavingExp(true);
    try {
      await api.createExpense(token, {
        category: expCategory,
        amount_inr: amt,
        activity_id: expActivity || null,
        expense_date: expDate,
        description: expDesc.trim(),
        cost_type: expType,
        per_passenger: expPerPax,
      });
      setExpAmount('');
      setExpDesc('');
      await loadAnalytics();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to record expense.');
    } finally {
      setSavingExp(false);
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    try {
      await api.deleteExpense(token, expenseId);
      await loadAnalytics();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to delete expense.');
    }
  };

  const exportAnalyticsCsv = () => {
    if (!analytics) return;
    const rows = [
      ['Metric', 'Value'],
      ['Period Start (IST)', analytics.period.start_date],
      ['Period End (IST)', analytics.period.end_date],
      ['Confirmed Booking Value (INR)', String(analytics.revenue_summary.confirmed_booking_value_inr)],
      ['Previous Period Value (INR)', String(analytics.revenue_summary.previous_period_value_inr)],
      ['Recorded Direct Costs (INR)', String(analytics.revenue_summary.recorded_direct_costs_inr)],
      ['Cost Coverage (%)', String(analytics.revenue_summary.cost_coverage_pct)],
      ['', ''],
      ['Activity', 'Bookings', 'Passengers', 'Confirmed Value (INR)', 'Direct Costs (INR)', 'Contribution Profit (INR)'],
      ...analytics.activity_performance.map((a) => [
        a.activity_name,
        String(a.bookings_count),
        String(a.passengers),
        String(a.confirmed_booking_value_inr),
        a.direct_costs_inr !== null ? String(a.direct_costs_inr) : 'Incomplete',
        a.contribution_profit_inr !== null ? String(a.contribution_profit_inr) : 'Incomplete',
      ]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `okghumo_analytics_${analytics.period.start_date}_to_${analytics.period.end_date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const maxTrendRev = Math.max(1, ...(analytics?.revenue_trend.map((r) => r.confirmed_booking_value_inr) || [1]));
  const maxFunnel = Math.max(1, ...(analytics?.conversion_funnel.map((f) => f.count) || [1]));

  return (
    <div className="space-y-6" data-testid="growth-analytics-tab">
      {/* Filter & Controls Bar */}
      <div className="panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[22px] font-semibold flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[var(--sun)]" aria-hidden="true" />
              Profit &amp; Growth Analytics
            </h3>
            <p className="text-xs muted">
              Reporting timezone: <strong>Asia/Kolkata (IST)</strong>
              {analytics?.last_updated && ` · Last updated: ${new Date(analytics.last_updated).toLocaleTimeString('en-IN')}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowTableView((v) => !v)}
              className={`chip text-xs${showTableView ? ' on' : ''}`}
            >
              {showTableView ? 'Show Charts' : 'Accessible Data Table'}
            </button>
            <button type="button" onClick={exportAnalyticsCsv} disabled={!analytics} className="btn ghost sm">
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export Analytics CSV
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPreset(p.id)}
              className={`chip text-xs${preset === p.id ? ' on' : ''}`}
            >
              {p.label}
            </button>
          ))}
          {preset === 'custom' && (
            <div className="flex items-center gap-1.5 text-xs">
              <input
                type="date"
                aria-label="Start date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="chip text-xs"
              />
              <span>to</span>
              <input
                type="date"
                aria-label="End date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="chip text-xs"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--line)] text-xs">
          <span className="muted font-semibold">View:</span>
          {(['daily', 'weekly', 'monthly'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGranularity(g)}
              className={`chip text-xs${granularity === g ? ' on' : ''}`}
            >
              {g.charAt(0).toUpperCase() + g.slice(1)}
            </button>
          ))}
          <select
            aria-label="Filter by activity"
            value={activityFilter}
            onChange={(e) => setActivityFilter(e.target.value)}
            className="chip text-xs"
          >
            <option value="">All Activities</option>
            {(analytics?.available_activities?.length
              ? analytics.available_activities
              : [
                  { activity_id: 'ACT_RAFTING_16KM', activity_name: '16 KM River Rafting' },
                  { activity_id: 'ACT_BUNGEE_83M', activity_name: '83m OG Bungee' },
                ]
            ).map((act) => (
              <option key={act.activity_id} value={act.activity_id}>
                {act.activity_name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by channel"
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            className="chip text-xs"
          >
            <option value="">All Channels</option>
            <option value="web_chat">Website Chat (Oki)</option>
            <option value="voice">Voice Assistant (Oki)</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="unattributed">Unattributed</option>
          </select>
          {loading && <span className="muted">Updating…</span>}
        </div>
      </div>

      {analytics && (
        <>
          {/* Actionable Business Scorecard */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3" data-testid="analytics-scorecard">
            {analytics.scorecard.map((sc) => (
              <button
                key={sc.label}
                type="button"
                onClick={() => onNavigateTab(sc.target_tab as ExtendedCommandTab)}
                className="card text-left hover:-translate-y-0.5 transition-transform"
              >
                <div className="text-[11px] muted">{sc.label}</div>
                <div className="text-xl font-bold mt-1">{sc.value}</div>
              </button>
            ))}
          </div>

          {/* Where Should I Focus? */}
          <div className="panel space-y-3" data-testid="where-to-focus-panel">
            <div>
              <h4 className="text-lg font-semibold flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[var(--sun)]" aria-hidden="true" />
                Where Should I Focus?
              </h4>
              <p className="text-xs muted">Evidence-backed opportunities detected from live trips, holds, rescue cases, and recorded costs.</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {analytics.insights.map((ins) => (
                <div key={ins.id} className="card space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="pill low">{ins.category}</span>
                  </div>
                  <div className="font-semibold text-sm">{ins.detected}</div>
                  <div className="muted">Evidence: {ins.evidence}</div>
                  <div className="text-[var(--ink-2)]">Why it matters: {ins.why_it_matters}</div>
                  <button
                    type="button"
                    onClick={() => onNavigateTab(ins.target_tab as ExtendedCommandTab)}
                    className="btn sun sm mt-1"
                  >
                    {ins.action}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Graph 1: Revenue Over Time + Graph 2: Activity Performance */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="panel space-y-3" data-testid="graph-revenue-trend">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h4 className="text-base font-semibold">1. Revenue Over Time (Confirmed Booking Value)</h4>
                  <p className="text-xs muted">
                    {analytics.period.start_date} to {analytics.period.end_date} · Click any bar to inspect bookings.
                  </p>
                </div>
                <div className="text-right text-xs">
                  <strong className="text-base">₹{analytics.revenue_summary.confirmed_booking_value_inr.toLocaleString('en-IN')}</strong>
                  <div className="muted">
                    Prev: ₹{analytics.revenue_summary.previous_period_value_inr.toLocaleString('en-IN')}
                    {analytics.revenue_summary.change_pct !== null && (
                      <span className="ml-1 font-semibold" style={{ color: analytics.revenue_summary.change_pct >= 0 ? 'var(--ok)' : 'var(--bad)' }}>
                        ({analytics.revenue_summary.change_pct >= 0 ? '+' : ''}{analytics.revenue_summary.change_pct}%)
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {analytics.revenue_trend.length === 0 ? (
                <div className="empty text-xs">No confirmed bookings in this date range.</div>
              ) : showTableView ? (
                <table className="dep">
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>Bookings</th>
                      <th>Guests</th>
                      <th>Confirmed Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.revenue_trend.map((pt) => (
                      <tr key={pt.period}>
                        <td data-l="Period">{pt.period}</td>
                        <td data-l="Bookings">{pt.bookings_count}</td>
                        <td data-l="Guests">{pt.passengers}</td>
                        <td data-l="Value">₹{pt.confirmed_booking_value_inr.toLocaleString('en-IN')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="space-y-2">
                  {analytics.revenue_trend.map((pt) => {
                    const pct = Math.round((pt.confirmed_booking_value_inr / maxTrendRev) * 100);
                    return (
                      <button
                        key={pt.period}
                        type="button"
                        onClick={() => setSelectedPeriod(pt)}
                        className="w-full text-left space-y-1 p-2 rounded-xl hover:bg-[var(--paper-2)] transition-colors"
                        title={`${pt.period}: ₹${pt.confirmed_booking_value_inr.toLocaleString('en-IN')} (${pt.bookings_count} bookings)`}
                      >
                        <div className="flex justify-between text-xs">
                          <strong>{pt.period}</strong>
                          <span>
                            ₹{pt.confirmed_booking_value_inr.toLocaleString('en-IN')} · {pt.bookings_count} booking(s)
                          </span>
                        </div>
                        <div className="seatbar" aria-hidden="true">
                          <i style={{ width: `${pct}%` }} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedPeriod && (
                <div className="note text-xs space-y-1">
                  <div className="flex justify-between">
                    <strong>Bookings on {selectedPeriod.period} ({selectedPeriod.bookings_count}):</strong>
                    <button type="button" onClick={() => setSelectedPeriod(null)} className="link-u">Close</button>
                  </div>
                  <div className="muted">IDs: {selectedPeriod.booking_ids.join(', ')}</div>
                </div>
              )}
            </div>

            {/* Graph 2: Activity Performance & Contribution Profit */}
            <div className="panel space-y-3" data-testid="graph-activity-performance">
              <div>
                <h4 className="text-base font-semibold">2. Activity Performance &amp; Contribution Profit</h4>
                <p className="text-xs muted">
                  Contribution Profit = Confirmed Booking Value − Recorded Direct Costs (cost coverage: {analytics.revenue_summary.cost_coverage_pct}%).
                </p>
              </div>
              {analytics.activity_performance.length === 0 ? (
                <div className="empty text-xs">No activity bookings in this range.</div>
              ) : (
                <div className="space-y-2">
                  {analytics.activity_performance.map((act, idx) => (
                    <button
                      key={act.activity_id}
                      type="button"
                      onClick={() => setSelectedActivity(act)}
                      className="card w-full text-left space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <strong>#{idx + 1} {act.activity_name}</strong>
                        {act.has_cost_data && act.contribution_profit_inr !== null ? (
                          act.contribution_profit_inr >= 0 ? (
                            <span className="pill ok">
                              Profit: +₹{act.contribution_profit_inr.toLocaleString('en-IN')} ({act.contribution_margin_pct}%)
                            </span>
                          ) : (
                            <span className="pill" style={{ background: '#f8dcd5', color: 'var(--bad)' }}>
                              Loss: -₹{Math.abs(act.contribution_profit_inr).toLocaleString('en-IN')}
                            </span>
                          )
                        ) : (
                          <span className="pill low">Cost data incomplete</span>
                        )}
                      </div>
                      <div className="text-xs muted">
                        Booking Value: ₹{act.confirmed_booking_value_inr.toLocaleString('en-IN')} · {act.bookings_count} bookings · {act.passengers} guests · Avg ₹{act.avg_booking_value_inr.toLocaleString('en-IN')}
                      </div>
                    </button>
                  ))}
                </div>
              )}
              {selectedActivity && (
                <div className="note text-xs space-y-1">
                  <div className="flex justify-between">
                    <strong>{selectedActivity.activity_name}</strong>
                    <button type="button" onClick={() => setSelectedActivity(null)} className="link-u">Close</button>
                  </div>
                  <div>
                    Confirmed Booking Value: ₹{selectedActivity.confirmed_booking_value_inr.toLocaleString('en-IN')} | Direct Costs:{' '}
                    {selectedActivity.direct_costs_inr !== null
                      ? `₹${selectedActivity.direct_costs_inr.toLocaleString('en-IN')} (${selectedActivity.cost_records_count} record(s))`
                      : 'Cost data incomplete — add expenses below'}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Graph 3: Seat Occupancy by Trip + Graph 4: Booking Conversion Funnel */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="panel space-y-3" data-testid="graph-trip-occupancy">
              <div>
                <h4 className="text-base font-semibold">3. Seat Occupancy by Trip (Current Live Snapshot)</h4>
                <p className="text-xs muted">Click any trip bar to inspect passengers and manage seats.</p>
              </div>
              <div className="space-y-2">
                {analytics.trip_occupancy.map((tr) => {
                  const slotObj = state.slots.find((s) => s.slot_id === tr.slot_id);
                  return (
                    <button
                      key={tr.slot_id}
                      type="button"
                      onClick={() => slotObj && onInspectTrip(slotObj)}
                      className="w-full text-left space-y-1 p-2 rounded-xl hover:bg-[var(--paper-2)] transition-colors"
                    >
                      <div className="flex justify-between text-xs">
                        <strong>{tr.label}</strong>
                        <span>
                          {tr.confirmed_seats} conf + {tr.held_seats} held / {tr.capacity} ({tr.occupancy_pct}%)
                        </span>
                      </div>
                      <div className={`seatbar${tr.demand_band === 'high' ? ' low' : ''}`} aria-hidden="true">
                        <i style={{ width: `${Math.min(100, tr.occupancy_pct)}%` }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="panel space-y-3" data-testid="graph-conversion-funnel">
              <div>
                <h4 className="text-base font-semibold">4. Turn More Enquiries into Bookings</h4>
                <p className="text-xs muted">Stage-to-stage conversion percentages from live enquiries to confirmed bookings.</p>
              </div>
              <div className="space-y-2.5">
                {analytics.conversion_funnel.map((st) => (
                  <div key={st.stage} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <strong>{st.stage}</strong>
                      <span>
                        {st.count} ({st.conversion_from_prev_pct}% from previous)
                      </span>
                    </div>
                    <div className="seatbar" aria-hidden="true">
                      <i style={{ width: `${Math.min(100, Math.round((st.count / maxFunnel) * 100))}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Graph 5: Channel Performance + Graph 6: Customer Retention + Graph 7: Revenue Recovery */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="panel space-y-3" data-testid="graph-channel-performance">
              <div>
                <h4 className="text-base font-semibold">5. Which Channel Brings More Bookings?</h4>
                <p className="text-xs muted">Distinguishes attributed channels from unattributed/direct bookings.</p>
              </div>
              <div className="space-y-2">
                {analytics.channel_performance.map((ch) => (
                  <div key={ch.channel} className="card text-xs space-y-1">
                    <div className="flex justify-between">
                      <strong>{CHANNEL_LABELS[ch.channel] || ch.channel}</strong>
                      <span className="pill glacier">{ch.conversion_rate_pct}% conv.</span>
                    </div>
                    <div className="muted">
                      {ch.enquiries_count} enquiries · {ch.bookings_count} bookings · ₹{ch.confirmed_booking_value_inr.toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel space-y-3" data-testid="graph-customer-retention">
              <div>
                <h4 className="text-base font-semibold">6. Understand Your Customers</h4>
                <p className="text-xs muted">New vs returning customers and repeat booking rate.</p>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="card">
                  <div className="muted">New Customers</div>
                  <strong className="text-xl">{analytics.customer_retention.new_customers}</strong>
                </div>
                <div className="card">
                  <div className="muted">Returning</div>
                  <strong className="text-xl">{analytics.customer_retention.returning_customers}</strong>
                </div>
                <div className="card">
                  <div className="muted">Repeat Rate</div>
                  <strong className="text-xl">{analytics.customer_retention.repeat_booking_rate_pct}%</strong>
                </div>
                <div className="card">
                  <div className="muted">Avg Booking</div>
                  <strong className="text-xl">₹{analytics.customer_retention.avg_booking_value_inr.toLocaleString('en-IN')}</strong>
                </div>
              </div>
              <button type="button" onClick={() => onNavigateTab('bookings')} className="btn ghost sm">
                Inspect Customer Bookings →
              </button>
            </div>

            <div className="panel space-y-3" data-testid="graph-revenue-recovery">
              <div>
                <h4 className="text-base font-semibold">7. Revenue at Risk vs Recovered</h4>
                <p className="text-xs muted">Rescue ledger totals without double-counting relocated bookings.</p>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="card">
                  <div className="muted">At Risk</div>
                  <strong className="text-xl" style={{ color: 'var(--bad)' }}>
                    ₹{analytics.rescue_recovery.revenue_at_risk_inr.toLocaleString('en-IN')}
                  </strong>
                </div>
                <div className="card">
                  <div className="muted">Recovered</div>
                  <strong className="text-xl" style={{ color: 'var(--ok)' }}>
                    ₹{analytics.rescue_recovery.recovered_booking_value_inr.toLocaleString('en-IN')}
                  </strong>
                </div>
              </div>
              <div className="text-xs muted">
                Pending rescues: {analytics.rescue_recovery.pending_rescue_cases} · Relocated: {analytics.rescue_recovery.rebooked_count} · Failed WhatsApp: {analytics.rescue_recovery.failed_notifications_count}
              </div>
              <button type="button" onClick={() => onNavigateTab('rescue')} className="btn sun sm">
                Open Rescue Operations
              </button>
            </div>
          </div>

          {/* Part 3: Cost & Expense Tracking Ledger */}
          <div className="panel space-y-4" data-testid="expense-ledger-panel">
            <div>
              <h4 className="text-lg font-semibold">Direct Cost &amp; Expense Ledger</h4>
              <p className="text-xs muted">
                Record guide, equipment, transport, or platform expenses in INR so OkGhumo calculates true Contribution Profit instead of guessing.
              </p>
            </div>

            <form onSubmit={handleAddExpense} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end text-xs">
              <label className="field">
                <span>Category</span>
                <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)}>
                  <option value="guide_instructor">Guide &amp; Instructor</option>
                  <option value="equipment">Equipment &amp; Gear</option>
                  <option value="transport">Transport</option>
                  <option value="vendor_payment">Vendor Payment</option>
                  <option value="marketing">Marketing</option>
                  <option value="platform_fee">Platform / Payment Fee</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label className="field">
                <span>Activity</span>
                <select value={expActivity} onChange={(e) => setExpActivity(e.target.value)}>
                  {(analytics?.available_activities?.length
                    ? analytics.available_activities
                    : [
                        { activity_id: 'ACT_RAFTING_16KM', activity_name: '16 KM Rafting' },
                        { activity_id: 'ACT_BUNGEE_83M', activity_name: '83m OG Bungee' },
                      ]
                  ).map((act) => (
                    <option key={act.activity_id} value={act.activity_id}>
                      {act.activity_name}
                    </option>
                  ))}
                  <option value="">General Overhead</option>
                </select>
              </label>
              <label className="field">
                <span>Amount (₹ INR)</span>
                <input
                  type="number"
                  min={1}
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  placeholder="e.g. 2500"
                />
              </label>
              <label className="field">
                <span>Date</span>
                <input type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} />
              </label>
              <label className="field">
                <span>Cost Type</span>
                <select
                  value={`${expType}:${expPerPax ? 'pax' : 'flat'}`}
                  onChange={(e) => {
                    const [t, p] = e.target.value.split(':');
                    setExpType(t as 'fixed' | 'variable');
                    setExpPerPax(p === 'pax');
                  }}
                >
                  <option value="fixed:flat">Fixed (Flat)</option>
                  <option value="variable:pax">Variable (Per Guest)</option>
                  <option value="variable:flat">Variable (Flat)</option>
                </select>
              </label>
              <label className="field">
                <span>Description</span>
                <input
                  type="text"
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                  placeholder="e.g. 2 river guides Saturday"
                />
              </label>
              <div className="sm:col-span-2 lg:col-span-6">
                <button type="submit" disabled={savingExp} className="btn sun sm">
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  {savingExp ? 'Saving…' : 'Record Expense'}
                </button>
              </div>
            </form>

            {expenses.length === 0 ? (
              <div className="empty text-xs">No expenses recorded yet. Add direct costs above to unlock Contribution Profit &amp; Margin rankings.</div>
            ) : (
              <table className="dep">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Description</th>
                    <th>Type</th>
                    <th>Amount (₹)</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((ex) => (
                    <tr key={ex.expense_id}>
                      <td data-l="Date">{ex.expense_date}</td>
                      <td data-l="Category">{ex.category.replace(/_/g, ' ')}</td>
                      <td data-l="Description">{ex.description}</td>
                      <td data-l="Type">{ex.cost_type}{ex.per_passenger ? ' / guest' : ''}</td>
                      <td data-l="Amount">₹{ex.amount_inr.toLocaleString('en-IN')}</td>
                      <td data-l="Action" className="act" style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          onClick={() => handleDeleteExpense(ex.expense_id)}
                          className="btn ghost sm"
                          aria-label={`Delete expense ${ex.description}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
