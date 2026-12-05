import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudRain,
  Download,
  Lock,
  PhoneOff,
  Play,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { api, DashboardState, TriageItem } from '../api';
import ImpactCalculator from './ImpactCalculator';

export default function CommandCenter() {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem('okghumo_owner_token'));
  const [username, setUsername] = useState('owner');
  const [password, setPassword] = useState('okghumo-demo-pass');
  const [authError, setAuthError] = useState<string | null>(null);

  const [state, setState] = useState<DashboardState | null>(null);
  const [selectedLead, setSelectedLead] = useState<Record<string, unknown> | null>(null);
  const [activeTab, setActiveTab] = useState<'operations' | 'gaps' | 'claims' | 'calculator'>('operations');
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [livePing, setLivePing] = useState<string | null>(null);
  const [demoRunning, setDemoRunning] = useState(false);

  // Knowledge gap approval drafts
  const [gapDrafts, setGapDrafts] = useState<Record<string, string>>({});

  // Batch cancellation modal state
  const [previewJob, setPreviewJob] = useState<Awaited<ReturnType<typeof api.previewReschedule>> | null>(null);
  const [confirmInput, setConfirmInput] = useState('');
  const [execResult, setExecResult] = useState<Awaited<ReturnType<typeof api.executeReschedule>> | null>(null);

  const fetchState = useCallback(async () => {
    if (!token) return;
    try {
      const data = await api.dashboardState(token);
      setState(data);
    } catch (e) {
      if (e instanceof Error && e.message.includes('401')) {
        sessionStorage.removeItem('okghumo_owner_token');
        setToken(null);
      }
    }
  }, [token]);

  useEffect(() => {
    fetchState();
    if (!token) return;
    const id = setInterval(fetchState, 2000);

    // WebSocket live activity feed
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${proto}//${window.location.host}/api/ws/dashboard`);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.event === 'customer_activity') {
            setLivePing(`Live ping: ${msg.payload.customer_name} (${(msg.payload.tools_used || []).join(', ') || msg.payload.channel})`);
            fetchState();
          }
        } catch {
          // ignore malformed ws frame
        }
      };
    } catch {
      // ignore ws init failure in test environments
    }

    return () => {
      clearInterval(id);
      if (ws) ws.close();
    };
  }, [token, fetchState]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.ownerLogin(username, password);
      sessionStorage.setItem('okghumo_owner_token', res.access_token);
      setToken(res.access_token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    }
  };

  const handleReset = async () => {
    if (!token) return;
    setBusyMsg('Resetting deterministic Saturday demo...');
    setErrorMsg(null);
    try {
      await api.resetDemo(token);
      setPreviewJob(null);
      setExecResult(null);
      setSelectedLead(null);
      await fetchState();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Reset failed');
    } finally {
      setBusyMsg(null);
    }
  };

  const openCustomer = async (leadId: string) => {
    if (!token) return;
    try {
      const detail = await api.customerDetail(token, leadId);
      setSelectedLead(detail);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Could not load customer');
    }
  };

  const handleOutbound = async (triage: TriageItem, outcome: 'REACHED' | 'NO_ANSWER' | 'FOLLOW_UP_REQUIRED') => {
    if (!token) return;
    setErrorMsg(null);
    try {
      await api.outboundOutcome(token, triage.triage_id, outcome, `Owner recorded ${outcome} from Command Center.`);
      await fetchState();
      if (selectedLead) await openCustomer(triage.lead_id);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Action blocked');
    }
  };

  const handlePreviewCancel = async (slotId: string) => {
    if (!token) return;
    setErrorMsg(null);
    setExecResult(null);
    try {
      const job = await api.previewReschedule(token, slotId, 'WEATHER / HIGH WATER');
      setPreviewJob(job);
      setConfirmInput('');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Preview failed');
    }
  };

  const handleExecuteCancel = async () => {
    if (!token || !previewJob) return;
    setErrorMsg(null);
    try {
      const res = await api.executeReschedule(token, previewJob.job_id, confirmInput, previewJob.preview_version);
      setExecResult(res);
      await fetchState();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Execution failed');
    }
  };

  const handleSimulateRain = async () => {
    if (!token) return;
    const nextStatus = state?.operator?.river_status === 'OPEN' ? 'WARNING_HOLD' : 'OPEN';
    await api.toggleWeather(token, nextStatus);
    await fetchState();
    if (nextStatus === 'WARNING_HOLD') {
      await handlePreviewCancel('SLOT_RAFT_1500');
    }
  };

  const handleExportCsv = async () => {
    if (!token) return;
    const res = await fetch('/api/dashboard/export-csv', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'okghumo_daily_report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePlayDemoScenario = async () => {
    if (!token || demoRunning) return;
    setDemoRunning(true);
    setErrorMsg(null);
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    try {
      setBusyMsg('Demo 1/5: Resetting Saturday fixtures...');
      await api.resetDemo(token);
      await fetchState();
      await wait(700);

      setBusyMsg('Demo 2/5: Rohit Verma placing 6-seat temporary hold...');
      const s1 = await api.createConversation({ phone: '+919800000103', name: 'Rohit Verma' });
      await api.sendMessage(s1.session_id, s1.session_token, 'Please hold 6 seats for 10:30 AM rafting');
      await fetchState();
      await wait(700);

      setBusyMsg('Demo 3/5: Resizing Rohit hold from 6 to 9 seats...');
      await api.sendMessage(s1.session_id, s1.session_token, 'Resize my hold to 9 people');
      await fetchState();
      await wait(700);

      setBusyMsg('Demo 4/5: Kabir (38kg bungee block) & Meera (pregnancy escalation)...');
      const s2 = await api.createConversation({ phone: '+919800000105', name: 'Kabir Das' });
      await api.sendMessage(s2.session_id, s2.session_token, 'Can I book 83m bungee? My weight is 38 kg.');
      const s3 = await api.createConversation({ phone: '+919800000104', name: 'Meera Joshi' });
      await api.sendMessage(s3.session_id, s3.session_token, 'Hi, I want rafting for 2 people, I am pregnant.');
      await fetchState();
      await wait(700);

      setBusyMsg('Demo 5/5: Opening 3 PM Weather Cancellation Recovery preview...');
      await handlePreviewCancel('SLOT_RAFT_1500');
      setBusyMsg('Demo scenario ready! Type the confirmation phrase below to execute.');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Demo scenario failed');
    } finally {
      setDemoRunning(false);
    }
  };

  if (!token) {
    return (
      <div className="max-w-md mx-auto mt-12 bg-white rounded-xl border border-slate-200 p-6 shadow-xs">
        <div className="flex items-center gap-2 text-slate-900 font-semibold text-lg mb-1">
          <Lock className="w-5 h-5 text-emerald-600" />
          Owner Command Center Login
        </div>
        <p className="text-xs text-slate-500 mb-4">Protected operational dashboard for Ganga Rapids Adventure Co.</p>
        <form onSubmit={handleLogin} className="space-y-3">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Owner username"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          {authError && <div className="text-xs text-rose-600">{authError}</div>}
          <button
            type="submit"
            className="w-full rounded-lg bg-slate-900 text-white py-2 text-sm font-medium hover:bg-slate-800"
          >
            Sign In
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* DemoBar */}
      <div className="bg-slate-900 text-white rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">Saturday DemoBar</span>
          <span className="text-xs text-slate-300">
            {state?.operator?.name || 'Ganga Rapids'} · River: {state?.operator?.river_status || 'OPEN'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePlayDemoScenario}
            disabled={demoRunning}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {demoRunning ? 'Running Demo...' : 'Play Demo Scenario'}
          </button>
          <button
            type="button"
            onClick={handleSimulateRain}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500"
          >
            <CloudRain className="w-3.5 h-3.5" />
            {state?.operator?.river_status === 'OPEN' ? 'Simulate Heavy Rain' : 'Clear Weather'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reset Demo
          </button>
          <button
            type="button"
            onClick={() => handlePreviewCancel('SLOT_RAFT_1500')}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            3 PM Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              sessionStorage.removeItem('okghumo_owner_token');
              setToken(null);
            }}
            className="text-xs text-slate-400 hover:text-white px-2"
          >
            Sign Out
          </button>
        </div>
      </div>

      {livePing && (
        <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-4 py-2 rounded-lg flex items-center justify-between">
          <span>{livePing}</span>
          <button type="button" onClick={() => setLivePing(null)} className="text-emerald-600 hover:underline">Dismiss</button>
        </div>
      )}
      {busyMsg && <div className="text-xs text-slate-600 bg-slate-100 px-4 py-2 rounded-lg">{busyMsg}</div>}
      {errorMsg && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 px-4 py-2 rounded-lg">{errorMsg}</div>}

      {/* 7 Operational Metrics */}
      {state && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {[
            { label: 'Total Enquiries', val: state.metrics.total_enquiries },
            { label: 'Needs Owner Call', val: state.metrics.needs_owner_call, accent: 'text-rose-600' },
            { label: 'Auto-Handled', val: state.metrics.auto_handled, accent: 'text-emerald-600' },
            { label: 'Safety Blocked', val: state.metrics.safety_blocked, accent: 'text-amber-600' },
            { label: 'Active Holds', val: state.metrics.active_holds },
            { label: 'Confirmed Bookings', val: state.metrics.confirmed_bookings },
            { label: 'Seats Filled', val: `${state.metrics.seats_filled_pct}%` },
          ].map((m) => (
            <div key={m.label} className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs">
              <div className="text-[11px] font-medium text-slate-500">{m.label}</div>
              <div className={`text-xl font-bold mt-1 ${m.accent || 'text-slate-900'}`}>{m.val}</div>
            </div>
          ))}
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'operations', label: 'SlotTracker & Triage' },
          { id: 'gaps', label: `Knowledge Gaps (${state?.knowledge_gaps.filter((g) => g.status === 'PENDING').length || 0})` },
          { id: 'claims', label: 'Claim Verifier' },
          { id: 'calculator', label: 'Impact Calculator' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as typeof activeTab)}
            className={`px-3.5 py-1.5 rounded-lg text-sm font-medium ${
              activeTab === tab.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Batch Cancellation Preview & Execute Modal/Panel */}
      {previewJob && (
        <div className="bg-white rounded-xl border-2 border-rose-300 p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">
              Batch Cancellation Recovery — {previewJob.source_slot_label} (Dry-Run Preview v{previewJob.preview_version})
            </h3>
            <button type="button" onClick={() => setPreviewJob(null)} className="text-xs text-slate-500 hover:text-slate-800">
              Close
            </button>
          </div>
          <div className="space-y-2">
            {previewJob.plan.map((item) => (
              <div key={item.booking_id} className="flex flex-wrap items-center justify-between gap-2 text-xs p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div>
                  <span className="font-semibold text-slate-900">{item.customer_name}</span> ({item.seats} seats · {item.booking_id})
                  {item.do_not_call && <span className="ml-2 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-semibold">DNC</span>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded font-semibold ${item.action === 'MOVE_WHOLE_GROUP' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                    {item.action === 'MOVE_WHOLE_GROUP' ? `Move → ${item.target_slot_label}` : 'Needs Owner Call'}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {!execResult ? (
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <input
                type="text"
                value={confirmInput}
                onChange={(e) => setConfirmInput(e.target.value)}
                placeholder={`Type: ${previewJob.exact_confirmation_phrase}`}
                className="flex-1 min-w-[260px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
              <button
                type="button"
                onClick={handleExecuteCancel}
                className="rounded-lg bg-rose-600 text-white px-4 py-1.5 text-sm font-medium hover:bg-rose-700"
              >
                Execute Batch Recovery
              </button>
              <button
                type="button"
                onClick={() => token && api.stopReschedule(token, previewJob.job_id)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
              >
                Stop
              </button>
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1">
              <div className="font-semibold">Execution Status: {execResult.status}</div>
              {execResult.results.map((r) => (
                <div key={r.booking_id}>
                  • {r.customer_name} ({r.seats} seats): <strong>{r.outcome}</strong> {r.target_slot_label ? `→ ${r.target_slot_label}` : r.reason}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'operations' && state && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* SlotTracker + TriageFeed */}
          <div className="lg:col-span-2 space-y-6">
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-semibold text-slate-900">SlotTracker (Live 2s Polling)</h3>
                <span className="text-[11px] text-slate-500">Backend Authoritative</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2">Slot</th>
                      <th className="py-2">Cap</th>
                      <th className="py-2">Conf</th>
                      <th className="py-2">Held</th>
                      <th className="py-2">Avail</th>
                      <th className="py-2">Status</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {state.slots.map((s) => (
                      <tr key={s.slot_id}>
                        <td className="py-2.5 font-medium text-slate-900">{s.label}</td>
                        <td className="py-2.5">{s.capacity}</td>
                        <td className="py-2.5">{s.confirmed_seats}</td>
                        <td className="py-2.5 text-amber-700 font-medium">{s.held_seats}</td>
                        <td className="py-2.5 font-semibold text-emerald-700">{s.available}</td>
                        <td className="py-2.5">
                          <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${s.status === 'OPEN' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                            {s.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          {s.status === 'OPEN' && s.confirmed_seats > 0 && (
                            <button
                              type="button"
                              onClick={() => handlePreviewCancel(s.slot_id)}
                              className="text-xs text-rose-600 hover:underline font-medium"
                            >
                              Cancel Batch
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-3">
              <h3 className="text-base font-semibold text-slate-900">TriageFeed</h3>
              <div className="space-y-2.5">
                {state.triage_items.map((t) => (
                  <div
                    key={t.triage_id}
                    className="p-3.5 rounded-lg border border-slate-200 hover:border-slate-300 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openCustomer(t.lead_id)}
                        className="text-sm font-semibold text-slate-900 hover:underline text-left flex items-center gap-1.5"
                      >
                        <span aria-hidden="true">
                          {t.group === 'AUTO_HANDLED' ? '🟢' : t.group === 'NEEDS_OWNER_CALL' ? '🟡' : '🔴'}
                        </span>
                        {t.customer_name} · {t.requested_activity}
                      </button>
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded ${t.group === 'NEEDS_OWNER_CALL' ? 'bg-rose-100 text-rose-800' : t.group === 'SAFETY_BLOCKED' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                          {t.group}
                        </span>
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {t.status}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-600">{t.ai_summary}</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => token && api.assignTriage(token, t.triage_id, 'owner').then(fetchState)}
                        className="text-xs px-2.5 py-1 rounded border border-slate-200 hover:bg-slate-50"
                      >
                        Assign to Owner
                      </button>
                      <button
                        type="button"
                        onClick={() => token && api.resolveTriage(token, t.triage_id, 'Resolved by owner').then(fetchState)}
                        className="text-xs px-2.5 py-1 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOutbound(t, 'REACHED')}
                        className="text-xs px-2.5 py-1 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100"
                      >
                        SIMULATED: Reached
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOutbound(t, 'NO_ANSWER')}
                        className="text-xs px-2.5 py-1 rounded bg-slate-100 text-slate-700 hover:bg-slate-200"
                      >
                        SIMULATED: No Answer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Customer Detail Panel */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs h-fit">
            <h3 className="text-base font-semibold text-slate-900 mb-3">Customer Detail</h3>
            {!selectedLead ? (
              <p className="text-xs text-slate-500">Click any customer in the TriageFeed to inspect their profile, safety screenings, holds, bookings, and interaction timeline.</p>
            ) : (
              (() => {
                const lead = selectedLead.lead as Record<string, unknown>;
                const holds = (selectedLead.active_holds as Array<Record<string, unknown>>) || [];
                const bookings = (selectedLead.bookings as Array<Record<string, unknown>>) || [];
                const screenings = (selectedLead.safety_screenings as Array<Record<string, unknown>>) || [];
                const timeline = (selectedLead.timeline as Array<Record<string, unknown>>) || [];
                return (
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-slate-900">{String(lead.name)}</span>
                      {Boolean(lead.do_not_call) && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-semibold">
                          <PhoneOff className="w-3 h-3" /> DNC
                        </span>
                      )}
                    </div>
                    <div className="text-slate-600">{String(lead.phone)} · Lang: {String(lead.preferred_lang)}</div>
                    <div className="p-2.5 rounded bg-slate-50 border border-slate-200 text-slate-700">
                      {String(lead.rolling_profile || '')}
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 mb-1">Bookings ({bookings.length}) · Holds ({holds.length})</div>
                      {bookings.map((b) => (
                        <div key={String(b.booking_id)} className="text-slate-600">
                          • {String(b.booking_id)}: {String(b.seats)} seats ({String(b.status)})
                        </div>
                      ))}
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 mb-1">Safety Screenings ({screenings.length})</div>
                      {screenings.map((sc) => (
                        <div key={String(sc.screening_id)} className="text-slate-600">
                          • <strong>{String(sc.decision)}</strong>: {String(sc.reason)}
                        </div>
                      ))}
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 mb-1">Interaction Timeline ({timeline.length})</div>
                      <div className="max-h-48 overflow-y-auto space-y-1.5">
                        {timeline.map((ev) => (
                          <div key={String(ev.event_id)} className="p-2 rounded bg-slate-50 border border-slate-100">
                            <span className="font-semibold text-slate-700">[{String(ev.actor)}]</span> {String(ev.content)}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}

      {activeTab === 'gaps' && state && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 shadow-xs">
          <h3 className="text-base font-semibold text-slate-900">Tool A — Knowledge-Gap Approval</h3>
          {state.knowledge_gaps.map((g) => (
            <div key={g.gap_id} className="p-4 rounded-lg border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm text-slate-900">{g.question}</span>
                <span className={`text-xs px-2 py-0.5 rounded font-medium ${g.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                  {g.status} · {g.occurrence_count}x asked
                </span>
              </div>
              {g.status === 'PENDING' ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={gapDrafts[g.gap_id] || ''}
                    onChange={(e) => setGapDrafts((prev) => ({ ...prev, [g.gap_id]: e.target.value }))}
                    placeholder="Draft owner-approved FAQ answer..."
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      token &&
                      gapDrafts[g.gap_id]?.trim() &&
                      api.approveGap(token, g.gap_id, gapDrafts[g.gap_id]).then(fetchState)
                    }
                    className="rounded-lg bg-emerald-600 text-white px-4 py-1.5 text-sm font-medium hover:bg-emerald-700"
                  >
                    Approve FAQ
                  </button>
                </div>
              ) : (
                <div className="text-xs text-emerald-800 bg-emerald-50 p-2 rounded">Approved Answer: {g.draft_answer}</div>
              )}
            </div>
          ))}
        </div>
      )}

      {activeTab === 'claims' && state && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 shadow-xs">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Tool C — Historical Claim Verifier
          </h3>
          <div className="space-y-2.5">
            {state.claim_evidence.map((c) => (
              <div key={c.claim_id} className="p-3.5 rounded-lg border border-slate-200 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">{c.claim_id} ({c.claim_category})</span>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold ${
                    c.verification_status === 'VERIFIED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : c.verification_status === 'UNSUPPORTED'
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}>
                    {c.verification_status === 'VERIFIED' ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                    {c.verification_status}
                  </span>
                </div>
                <p className="text-slate-700">"{c.claim_text}"</p>
                <p className="text-slate-500">Evidence ({c.evidence_ref}): {c.verification_reason}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'calculator' && state && (
        <ImpactCalculator demoEnquiriesCount={state.metrics.total_enquiries} />
      )}
    </div>
  );
}
