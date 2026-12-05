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
import { api, API_BASE, DashboardState, TriageItem } from '../api';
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

  const [gapDrafts, setGapDrafts] = useState<Record<string, string>>({});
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

    const wsBase = API_BASE
      ? API_BASE.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${wsBase}/api/ws/dashboard`);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.event === 'customer_activity') {
            setLivePing(
              `Live ping: ${msg.payload.customer_name} (${(msg.payload.tools_used || []).join(', ') || msg.payload.channel})`
            );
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
    const res = await fetch(`${API_BASE}/api/dashboard/export-csv`, {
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
      <div className="max-w-md mx-auto mt-[76px] bg-[#FFFFFF] rounded-[14px] border border-[#E6E7EC] p-[24px] shadow-[0_2px_12px_rgba(11,11,18,0.04)]">
        <div className="flex items-center gap-[8px] text-[#0B0B12] font-semibold text-[23px] leading-[28px] mb-[6px]">
          <Lock className="w-5 h-5 text-[#FF7A26]" />
          Owner Command Center Login
        </div>
        <p className="text-[14px] leading-[20px] text-[#6B6F7C] mb-[24px]">
          Protected operational dashboard for Ganga Rapids Adventure Co.
        </p>
        <form onSubmit={handleLogin} className="space-y-[14px]">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Owner username"
            className="w-full rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] placeholder-[#A7AAB8] px-[16px] py-[12px] text-[16px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] placeholder-[#A7AAB8] px-[16px] py-[12px] text-[16px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
          />
          {authError && <div className="text-[12px] font-medium text-[#E5484D]">{authError}</div>}
          <button
            type="submit"
            className="w-full h-[48px] rounded-full bg-[#0B0B12] text-[#FFFFFF] px-[22px] text-[15px] font-semibold hover:opacity-90 transition"
          >
            Sign In
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-[26px]">
      {/* DemoBar */}
      <div className="bg-[#FFFFFF] text-[#0B0B12] rounded-[14px] border border-[#E6E7EC] px-[24px] py-[14px] flex flex-wrap items-center justify-between gap-[14px] shadow-[0_2px_12px_rgba(11,11,18,0.04)]">
        <div className="flex items-center gap-[14px]">
          <span className="text-[12px] leading-[16px] font-semibold uppercase tracking-[0.08em] text-[#FF7A26]">
            Saturday DemoBar
          </span>
          <span className="text-[14px] leading-[20px] font-medium text-[#6B6F7C]">
            {state?.operator?.name || 'Ganga Rapids'} · River: {state?.operator?.river_status || 'OPEN'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-[8px]">
          <button
            type="button"
            onClick={handlePlayDemoScenario}
            disabled={demoRunning}
            className="inline-flex items-center gap-[6px] h-[40px] px-[18px] rounded-full bg-[#0B0B12] text-[#FFFFFF] text-[14px] font-semibold hover:opacity-90 disabled:opacity-50 transition"
          >
            <Play className="w-3.5 h-3.5 text-[#FF7A26]" />
            {demoRunning ? 'Running Demo...' : 'Play Demo Scenario'}
          </button>
          <button
            type="button"
            onClick={handleSimulateRain}
            className="inline-flex items-center gap-[6px] h-[40px] px-[18px] rounded-full bg-[#FF7A26] text-[#FFFFFF] text-[14px] font-semibold hover:opacity-90 transition"
          >
            <CloudRain className="w-3.5 h-3.5" />
            {state?.operator?.river_status === 'OPEN' ? 'Simulate Heavy Rain' : 'Clear Weather'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-[6px] h-[40px] px-[18px] rounded-full bg-[#FFFFFF] text-[#0B0B12] border border-[#E6E7EC] text-[14px] font-medium hover:bg-[#F5F5F7] transition"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-[6px] h-[40px] px-[18px] rounded-full bg-[#FFFFFF] text-[#0B0B12] border border-[#E6E7EC] text-[14px] font-medium hover:bg-[#F5F5F7] transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reset Demo
          </button>
          <button
            type="button"
            onClick={() => handlePreviewCancel('SLOT_RAFT_1500')}
            className="inline-flex items-center gap-[6px] h-[40px] px-[18px] rounded-full bg-[#E5484D] text-[#FFFFFF] text-[14px] font-semibold hover:opacity-90 transition"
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
            className="text-[14px] font-medium text-[#6B6F7C] hover:text-[#0B0B12] px-[8px]"
          >
            Sign Out
          </button>
        </div>
      </div>

      {livePing && (
        <div className="text-[14px] text-[#0B0B12] bg-[#FFFFFF] border border-[#FF7A26] px-[16px] py-[12px] rounded-[14px] flex items-center justify-between">
          <span className="font-medium">{livePing}</span>
          <button type="button" onClick={() => setLivePing(null)} className="text-[12px] font-semibold text-[#FF7A26] hover:underline">
            Dismiss
          </button>
        </div>
      )}
      {busyMsg && <div className="text-[14px] font-medium text-[#6B6F7C] bg-[#FFFFFF] border border-[#E6E7EC] px-[16px] py-[10px] rounded-[14px]">{busyMsg}</div>}
      {errorMsg && <div className="text-[14px] font-medium text-[#E5484D] bg-[#FFFFFF] border border-[#E5484D] px-[16px] py-[10px] rounded-[14px]">{errorMsg}</div>}

      {/* 7 Operational Metrics */}
      {state && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-[14px]">
          {[
            { label: 'Total Enquiries', val: state.metrics.total_enquiries },
            { label: 'Needs Owner Call', val: state.metrics.needs_owner_call, accent: 'text-[#E5484D]' },
            { label: 'Auto-Handled', val: state.metrics.auto_handled, accent: 'text-[#0B0B12]' },
            { label: 'Safety Blocked', val: state.metrics.safety_blocked, accent: 'text-[#FF7A26]' },
            { label: 'Active Holds', val: state.metrics.active_holds },
            { label: 'Confirmed Bookings', val: state.metrics.confirmed_bookings },
            { label: 'Seats Filled', val: `${state.metrics.seats_filled_pct}%` },
          ].map((m) => (
            <div key={m.label} className="bg-[#FFFFFF] rounded-[9px] border border-[#E6E7EC] p-[14px] shadow-[0_1px_4px_rgba(11,11,18,0.03)]">
              <div className="text-[12px] leading-[16px] font-medium text-[#6B6F7C]">{m.label}</div>
              <div className={`text-[23px] leading-[28px] font-semibold mt-[6px] ${m.accent || 'text-[#0B0B12]'}`}>{m.val}</div>
            </div>
          ))}
        </div>
      )}

      {/* Sub-navigation Chips */}
      <div className="flex flex-wrap gap-[8px] border-b border-[#E6E7EC] pb-[14px]">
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
            className={`px-[14px] py-[8px] rounded-full text-[14px] leading-[20px] font-medium border transition ${
              activeTab === tab.id
                ? 'bg-[#0B0B12] text-[#FFFFFF] border-[#0B0B12]'
                : 'bg-[#FFFFFF] text-[#0B0B12] border-[#E6E7EC] hover:bg-[#F5F5F7]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Batch Cancellation Preview & Execute Panel */}
      {previewJob && (
        <div className="bg-[#FFFFFF] rounded-[14px] border-2 border-[#E5484D] p-[24px] space-y-[14px] shadow-[0_4px_20px_rgba(11,11,18,0.06)]">
          <div className="flex items-center justify-between">
            <h3 className="text-[18px] leading-[28px] font-semibold text-[#0B0B12]">
              Batch Cancellation Recovery — {previewJob.source_slot_label} (Preview v{previewJob.preview_version})
            </h3>
            <button type="button" onClick={() => setPreviewJob(null)} className="text-[14px] font-medium text-[#6B6F7C] hover:text-[#0B0B12]">
              Close
            </button>
          </div>
          <div className="space-y-[6px]">
            {previewJob.plan.map((item) => (
              <div key={item.booking_id} className="flex flex-wrap items-center justify-between gap-[8px] text-[14px] p-[12px] rounded-[9px] bg-[#F5F5F7] border border-[#E6E7EC]">
                <div>
                  <span className="font-semibold text-[#0B0B12]">{item.customer_name}</span> ({item.seats} seats · {item.booking_id})
                  {item.do_not_call && (
                    <span className="ml-[8px] px-[8px] py-[2px] rounded-full bg-[#FFFFFF] border border-[#E5484D] text-[#E5484D] text-[12px] font-semibold">
                      DNC
                    </span>
                  )}
                </div>
                <span
                  className={`px-[14px] py-[4px] rounded-full text-[12px] font-semibold ${
                    item.action === 'MOVE_WHOLE_GROUP'
                      ? 'bg-[#0B0B12] text-[#FFFFFF]'
                      : 'bg-[#FFFFFF] text-[#E5484D] border border-[#E5484D]'
                  }`}
                >
                  {item.action === 'MOVE_WHOLE_GROUP' ? `Move → ${item.target_slot_label}` : 'Needs Owner Call'}
                </span>
              </div>
            ))}
          </div>

          {!execResult ? (
            <div className="flex flex-wrap items-center gap-[8px] pt-[6px]">
              <input
                type="text"
                value={confirmInput}
                onChange={(e) => setConfirmInput(e.target.value)}
                placeholder={`Type: ${previewJob.exact_confirmation_phrase}`}
                className="flex-1 min-w-[260px] rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] px-[16px] py-[10px] text-[14px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
              />
              <button
                type="button"
                onClick={handleExecuteCancel}
                className="h-[40px] rounded-full bg-[#E5484D] text-[#FFFFFF] px-[18px] text-[14px] font-semibold hover:opacity-90 transition"
              >
                Execute Batch Recovery
              </button>
              <button
                type="button"
                onClick={() => token && api.stopReschedule(token, previewJob.job_id)}
                className="h-[40px] rounded-full bg-[#FFFFFF] border border-[#E6E7EC] px-[18px] text-[14px] font-medium text-[#0B0B12] hover:bg-[#F5F5F7] transition"
              >
                Stop
              </button>
            </div>
          ) : (
            <div className="p-[14px] rounded-[9px] bg-[#F5F5F7] border border-[#E6E7EC] text-[14px] text-[#0B0B12] space-y-[4px]">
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
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-[24px]">
          {/* SlotTracker + TriageFeed */}
          <div className="lg:col-span-2 space-y-[26px]">
            <div className="bg-[#FFFFFF] rounded-[14px] border border-[#E6E7EC] p-[24px] shadow-[0_2px_12px_rgba(11,11,18,0.04)]">
              <div className="flex items-center justify-between mb-[14px]">
                <h3 className="text-[23px] leading-[28px] font-semibold text-[#0B0B12]">SlotTracker</h3>
                <span className="text-[12px] font-medium text-[#6B6F7C]">Live 2s Polling · Backend Authoritative</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[14px] text-left">
                  <thead className="text-[12px] font-semibold text-[#6B6F7C] border-b border-[#E6E7EC]">
                    <tr>
                      <th className="py-[10px]">Slot</th>
                      <th className="py-[10px]">Cap</th>
                      <th className="py-[10px]">Conf</th>
                      <th className="py-[10px]">Held</th>
                      <th className="py-[10px]">Avail</th>
                      <th className="py-[10px]">Status</th>
                      <th className="py-[10px] text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6E7EC]">
                    {state.slots.map((s) => (
                      <tr key={s.slot_id}>
                        <td className="py-[12px] font-semibold text-[#0B0B12]">{s.label}</td>
                        <td className="py-[12px] text-[#6B6F7C]">{s.capacity}</td>
                        <td className="py-[12px] text-[#6B6F7C]">{s.confirmed_seats}</td>
                        <td className="py-[12px] text-[#FF7A26] font-semibold">{s.held_seats}</td>
                        <td className="py-[12px] font-semibold text-[#0B0B12]">{s.available}</td>
                        <td className="py-[12px]">
                          <span
                            className={`text-[12px] px-[10px] py-[2px] rounded-full font-semibold ${
                              s.status === 'OPEN'
                                ? 'bg-[#F5F5F7] text-[#0B0B12]'
                                : 'bg-[#FFFFFF] text-[#E5484D] border border-[#E5484D]'
                            }`}
                          >
                            {s.status}
                          </span>
                        </td>
                        <td className="py-[12px] text-right">
                          {s.status === 'OPEN' && s.confirmed_seats > 0 && (
                            <button
                              type="button"
                              onClick={() => handlePreviewCancel(s.slot_id)}
                              className="text-[12px] text-[#E5484D] hover:underline font-semibold"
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

            <div className="bg-[#FFFFFF] rounded-[14px] border border-[#E6E7EC] p-[24px] shadow-[0_2px_12px_rgba(11,11,18,0.04)] space-y-[14px]">
              <h3 className="text-[23px] leading-[28px] font-semibold text-[#0B0B12]">TriageFeed</h3>
              <div className="space-y-[14px]">
                {state.triage_items.map((t) => (
                  <div
                    key={t.triage_id}
                    className="p-[16px] rounded-[9px] border border-[#E6E7EC] hover:border-[#A7AAB8] space-y-[8px] transition"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-[8px]">
                      <button
                        type="button"
                        onClick={() => openCustomer(t.lead_id)}
                        className="text-[15px] font-semibold text-[#0B0B12] hover:underline text-left flex items-center gap-[6px]"
                      >
                        <span aria-hidden="true">
                          {t.group === 'AUTO_HANDLED' ? '🟢' : t.group === 'NEEDS_OWNER_CALL' ? '🟡' : '🔴'}
                        </span>
                        {t.customer_name} · {t.requested_activity}
                      </button>
                      <div className="flex items-center gap-[6px]">
                        <span
                          className={`text-[12px] font-semibold px-[10px] py-[2px] rounded-full ${
                            t.group === 'NEEDS_OWNER_CALL'
                              ? 'bg-[#F5F5F7] text-[#FF7A26] border border-[#FF7A26]'
                              : t.group === 'SAFETY_BLOCKED'
                              ? 'bg-[#FFFFFF] text-[#E5484D] border border-[#E5484D]'
                              : 'bg-[#0B0B12] text-[#FFFFFF]'
                          }`}
                        >
                          {t.group}
                        </span>
                        <span className="text-[12px] font-medium px-[10px] py-[2px] rounded-full bg-[#F5F5F7] text-[#6B6F7C]">
                          {t.status}
                        </span>
                      </div>
                    </div>
                    <p className="text-[14px] leading-[20px] text-[#6B6F7C]">{t.ai_summary}</p>
                    <div className="flex flex-wrap gap-[6px] pt-[4px]">
                      <button
                        type="button"
                        onClick={() => token && api.assignTriage(token, t.triage_id, 'owner').then(fetchState)}
                        className="text-[12px] font-medium px-[14px] py-[6px] rounded-full border border-[#E6E7EC] text-[#0B0B12] hover:bg-[#F5F5F7] transition"
                      >
                        Assign to Owner
                      </button>
                      <button
                        type="button"
                        onClick={() => token && api.resolveTriage(token, t.triage_id, 'Resolved by owner').then(fetchState)}
                        className="text-[12px] font-semibold px-[14px] py-[6px] rounded-full bg-[#0B0B12] text-[#FFFFFF] hover:opacity-90 transition"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOutbound(t, 'REACHED')}
                        className="text-[12px] font-medium px-[14px] py-[6px] rounded-full border border-[#FF7A26] text-[#FF7A26] hover:bg-[#F5F5F7] transition"
                      >
                        SIMULATED: Reached
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOutbound(t, 'NO_ANSWER')}
                        className="text-[12px] font-medium px-[14px] py-[6px] rounded-full bg-[#F5F5F7] text-[#6B6F7C] hover:text-[#0B0B12] transition"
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
          <div className="bg-[#FFFFFF] rounded-[14px] border border-[#E6E7EC] p-[24px] shadow-[0_2px_12px_rgba(11,11,18,0.04)] h-fit">
            <h3 className="text-[23px] leading-[28px] font-semibold text-[#0B0B12] mb-[14px]">Customer Detail</h3>
            {!selectedLead ? (
              <p className="text-[14px] leading-[20px] text-[#6B6F7C]">
                Click any customer in the TriageFeed to inspect their profile, safety screenings, holds, bookings, and interaction timeline.
              </p>
            ) : (
              (() => {
                const lead = selectedLead.lead as Record<string, unknown>;
                const holds = (selectedLead.active_holds as Array<Record<string, unknown>>) || [];
                const bookings = (selectedLead.bookings as Array<Record<string, unknown>>) || [];
                const screenings = (selectedLead.safety_screenings as Array<Record<string, unknown>>) || [];
                const timeline = (selectedLead.timeline as Array<Record<string, unknown>>) || [];
                return (
                  <div className="space-y-[14px] text-[14px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[16px] font-semibold text-[#0B0B12]">{String(lead.name)}</span>
                      {Boolean(lead.do_not_call) && (
                        <span className="inline-flex items-center gap-[4px] px-[10px] py-[2px] rounded-full border border-[#E5484D] text-[#E5484D] text-[12px] font-semibold">
                          <PhoneOff className="w-3 h-3" /> DNC
                        </span>
                      )}
                    </div>
                    <div className="text-[#6B6F7C] text-[12px]">{String(lead.phone)} · Lang: {String(lead.preferred_lang)}</div>
                    <div className="p-[14px] rounded-[9px] bg-[#F5F5F7] border border-[#E6E7EC] text-[#0B0B12] text-[13px]">
                      {String(lead.rolling_profile || '')}
                    </div>
                    <div>
                      <div className="font-semibold text-[#0B0B12] mb-[4px]">Bookings ({bookings.length}) · Holds ({holds.length})</div>
                      {bookings.map((b) => (
                        <div key={String(b.booking_id)} className="text-[#6B6F7C] text-[12px]">
                          • {String(b.booking_id)}: {String(b.seats)} seats ({String(b.status)})
                        </div>
                      ))}
                    </div>
                    <div>
                      <div className="font-semibold text-[#0B0B12] mb-[4px]">Safety Screenings ({screenings.length})</div>
                      {screenings.map((sc) => (
                        <div key={String(sc.screening_id)} className="text-[#6B6F7C] text-[12px]">
                          • <strong>{String(sc.decision)}</strong>: {String(sc.reason)}
                        </div>
                      ))}
                    </div>
                    <div>
                      <div className="font-semibold text-[#0B0B12] mb-[6px]">Interaction Timeline ({timeline.length})</div>
                      <div className="max-h-48 overflow-y-auto space-y-[6px]">
                        {timeline.map((ev) => (
                          <div key={String(ev.event_id)} className="p-[10px] rounded-[9px] bg-[#F5F5F7] border border-[#E6E7EC] text-[12px]">
                            <span className="font-semibold text-[#0B0B12]">[{String(ev.actor)}]</span> {String(ev.content)}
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
        <div className="bg-[#FFFFFF] rounded-[14px] border border-[#E6E7EC] p-[24px] space-y-[14px] shadow-[0_2px_12px_rgba(11,11,18,0.04)]">
          <h3 className="text-[23px] leading-[28px] font-semibold text-[#0B0B12]">Tool A — Knowledge-Gap Approval</h3>
          {state.knowledge_gaps.map((g) => (
            <div key={g.gap_id} className="p-[16px] rounded-[9px] border border-[#E6E7EC] space-y-[10px]">
              <div className="flex items-center justify-between gap-[8px]">
                <span className="font-semibold text-[15px] text-[#0B0B12]">{g.question}</span>
                <span
                  className={`text-[12px] px-[10px] py-[2px] rounded-full font-semibold ${
                    g.status === 'APPROVED'
                      ? 'bg-[#0B0B12] text-[#FFFFFF]'
                      : 'bg-[#F5F5F7] text-[#FF7A26] border border-[#E6E7EC]'
                  }`}
                >
                  {g.status} · {g.occurrence_count}x asked
                </span>
              </div>
              {g.status === 'PENDING' ? (
                <div className="flex gap-[8px]">
                  <input
                    type="text"
                    value={gapDrafts[g.gap_id] || ''}
                    onChange={(e) => setGapDrafts((prev) => ({ ...prev, [g.gap_id]: e.target.value }))}
                    placeholder="Draft owner-approved FAQ answer..."
                    className="flex-1 rounded-[14px] border border-[#E6E7EC] px-[16px] py-[10px] text-[14px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      token &&
                      gapDrafts[g.gap_id]?.trim() &&
                      api.approveGap(token, g.gap_id, gapDrafts[g.gap_id]).then(fetchState)
                    }
                    className="h-[40px] rounded-full bg-[#0B0B12] text-[#FFFFFF] px-[18px] text-[14px] font-semibold hover:opacity-90 transition"
                  >
                    Approve FAQ
                  </button>
                </div>
              ) : (
                <div className="text-[13px] text-[#0B0B12] bg-[#F5F5F7] p-[12px] rounded-[9px]">
                  Approved Answer: {g.draft_answer}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {activeTab === 'claims' && state && (
        <div className="bg-[#FFFFFF] rounded-[14px] border border-[#E6E7EC] p-[24px] space-y-[14px] shadow-[0_2px_12px_rgba(11,11,18,0.04)]">
          <h3 className="text-[23px] leading-[28px] font-semibold text-[#0B0B12] flex items-center gap-[8px]">
            <ShieldCheck className="w-5 h-5 text-[#FF7A26]" />
            Tool C — Historical Claim Verifier
          </h3>
          <div className="space-y-[10px]">
            {state.claim_evidence.map((c) => (
              <div key={c.claim_id} className="p-[14px] rounded-[9px] border border-[#E6E7EC] text-[13px] space-y-[4px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0B0B12]">{c.claim_id} ({c.claim_category})</span>
                  <span
                    className={`inline-flex items-center gap-[4px] px-[10px] py-[2px] rounded-full text-[12px] font-semibold ${
                      c.verification_status === 'VERIFIED'
                        ? 'bg-[#0B0B12] text-[#FFFFFF]'
                        : c.verification_status === 'UNSUPPORTED'
                        ? 'bg-[#FFFFFF] text-[#E5484D] border border-[#E5484D]'
                        : 'bg-[#F5F5F7] text-[#FF7A26]'
                    }`}
                  >
                    {c.verification_status === 'VERIFIED' ? <CheckCircle2 className="w-3 h-3 text-[#FF7A26]" /> : <XCircle className="w-3 h-3" />}
                    {c.verification_status}
                  </span>
                </div>
                <p className="text-[#0B0B12]">"{c.claim_text}"</p>
                <p className="text-[#6B6F7C]">Evidence ({c.evidence_ref}): {c.verification_reason}</p>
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
