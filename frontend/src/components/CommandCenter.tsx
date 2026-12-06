import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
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
import {
  api,
  API_BASE,
  ApiError,
  type AdminSupportChatListItem,
  type DashboardState,
  type PromiseBoardResponse,
  type RescueLedgerResponse,
  type RiverRosterItem,
  type SlotItem,
  type SupportChatState,
  type TriageItem,
} from '../api';
import {
  formatCheckInStatus,
  formatRescueStatus,
  formatSafetyClearance,
  formatSlotStatus,
  TAB_HELP,
} from './commandCenterCopy';
import {
  BookingsDirectoryTab,
  CommandCentreOverviewTab,
  type ExtendedCommandTab,
  GlobalCommandSearch,
  OkiPerformanceOverview,
  UniversalSlideOverDrawer,
  VoiceAndWhatsAppTab,
} from './CommandCenterModules';
import GrowthAnalyticsTab from './GrowthAnalyticsTab';
import ImpactCalculator from './ImpactCalculator';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildWhatsAppUrl } from '../utils/whatsapp';

type CommandTab = ExtendedCommandTab;

function riverStatusBadge(status?: string): { className: string; style?: CSSProperties } {
  if (status === 'WARNING_HOLD') return { className: 'pill low' };
  if (status === 'MONSOON_CLOSED') {
    return { className: 'pill', style: { background: '#f8dcd5', color: 'var(--bad)' } };
  }
  return { className: 'pill ok' };
}

export default function CommandCenter() {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem('okghumo_owner_token'));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [state, setState] = useState<DashboardState | null>(null);
  const [selectedLead, setSelectedLead] = useState<Record<string, unknown> | null>(null);
  const [selectedTrip, setSelectedTrip] = useState<SlotItem | null>(null);
  const [activeTab, setActiveTab] = useState<CommandTab>('overview');
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [livePing, setLivePing] = useState<string | null>(null);
  const [demoRunning, setDemoRunning] = useState(false);

  const [gapDrafts, setGapDrafts] = useState<Record<string, string>>({});
  const [previewJob, setPreviewJob] = useState<Awaited<ReturnType<typeof api.previewReschedule>> | null>(null);
  const [confirmInput, setConfirmInput] = useState('');
  const [execResult, setExecResult] = useState<Awaited<ReturnType<typeof api.executeReschedule>> | null>(null);

  const [supportChats, setSupportChats] = useState<AdminSupportChatListItem[]>([]);
  const [rescueLedger, setRescueLedger] = useState<RescueLedgerResponse | null>(null);
  const [rosterItems, setRosterItems] = useState<RiverRosterItem[]>([]);
  const [rosterSlotFilter, setRosterSlotFilter] = useState<string>('');
  const [promiseBoard, setPromiseBoard] = useState<PromiseBoardResponse | null>(null);
  const [promiseFilter, setPromiseFilter] = useState<string>('all');
  const [ruleCategoryDraft, setRuleCategoryDraft] = useState<Record<string, string>>({});
  const [ruleScopeDraft, setRuleScopeDraft] = useState<Record<string, string>>({});
  const [showArchivedChats, setShowArchivedChats] = useState(false);
  const [activeSupportChat, setActiveSupportChat] = useState<SupportChatState | null>(null);
  const [adminReplyInput, setAdminReplyInput] = useState('');
  const [rescueTargets, setRescueTargets] = useState<Record<string, string>>({});
  const [showDemoTools, setShowDemoTools] = useState(false);
  const activeSupportChatIdRef = useRef<string | null>(null);
  const fetchInFlightRef = useRef(false);
  const wsConnectedRef = useRef(false);
  const activeTabRef = useRef<CommandTab>(activeTab);
  const hasLoadedSecondaryRef = useRef(false);
  const filtersRef = useRef({ showArchivedChats, promiseFilter, rosterSlotFilter });
  const [wsConnected, setWsConnected] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  useEffect(() => {
    activeSupportChatIdRef.current = activeSupportChat?.id ?? null;
  }, [activeSupportChat?.id]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    filtersRef.current = { showArchivedChats, promiseFilter, rosterSlotFilter };
  }, [showArchivedChats, promiseFilter, rosterSlotFilter]);

  const fetchStateWithOptions = useCallback(async (forceSecondary: boolean) => {
    if (!token || fetchInFlightRef.current) return;
    fetchInFlightRef.current = true;
    try {
      const data = await api.dashboardState(token);
      setState(data);
      const {
        showArchivedChats: archived,
        promiseFilter: pFilter,
        rosterSlotFilter: rFilter,
      } = filtersRef.current;
      const loadAllSecondary = !hasLoadedSecondaryRef.current || forceSecondary;
      const tab = activeTabRef.current;

      const [chatsRes, ledgerRes, boardRes, rosterRes] = await Promise.all([
        loadAllSecondary || tab === 'live_chat'
          ? api.adminListChats(token, archived).catch(() => ({ chats: [] }))
          : Promise.resolve(null),
        loadAllSecondary || tab === 'rescue'
          ? api.getRescueLedger(token).catch(() => null)
          : Promise.resolve(null),
        loadAllSecondary || tab === 'promises'
          ? api.getPromiseBoard(token, pFilter).catch(() => null)
          : Promise.resolve(null),
        loadAllSecondary || tab === 'roster'
          ? api.getRiverRoster(token, rFilter || undefined).catch(() => null)
          : Promise.resolve(null),
      ]);
      hasLoadedSecondaryRef.current = true;
      if (chatsRes) setSupportChats(chatsRes.chats || []);
      if (ledgerRes) setRescueLedger(ledgerRes);
      if (boardRes) setPromiseBoard(boardRes);
      if (rosterRes) setRosterItems(rosterRes.participants || []);
      setLastSyncedAt(
        new Intl.DateTimeFormat('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        }).format(new Date())
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        sessionStorage.removeItem('okghumo_owner_token');
        setToken(null);
      }
    } finally {
      fetchInFlightRef.current = false;
    }
  }, [token]);

  const fetchState = useCallback(() => fetchStateWithOptions(true), [fetchStateWithOptions]);
  const pollStateRef = useRef(() => fetchStateWithOptions(false));
  pollStateRef.current = () => fetchStateWithOptions(false);
  const forceRefreshRef = useRef(fetchState);
  forceRefreshRef.current = fetchState;

  useEffect(() => {
    if (!token) {
      hasLoadedSecondaryRef.current = false;
      return;
    }
    void forceRefreshRef.current();
  }, [token, showArchivedChats, promiseFilter, rosterSlotFilter]);

  useEffect(() => {
    if (!token) return;

    let timerId: number | undefined;
    let disposed = false;

    const schedulePoll = () => {
      if (disposed) return;
      const delay = wsConnectedRef.current ? 30000 : 8000;
      timerId = window.setTimeout(() => {
        if (disposed) return;
        if (typeof document === 'undefined' || !document.hidden) {
          void pollStateRef.current();
        }
        schedulePoll();
      }, delay);
    };
    schedulePoll();

    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void pollStateRef.current();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      disposed = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [token]);

  useEffect(() => {
    if (!token) return;

    const wsBase = API_BASE
      ? API_BASE.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${wsBase}/api/ws/dashboard`, ['okghumo-owner', token]);
      ws.onopen = () => {
        wsConnectedRef.current = true;
        setWsConnected(true);
      };
      ws.onclose = () => {
        wsConnectedRef.current = false;
        setWsConnected(false);
      };
      ws.onerror = () => {
        wsConnectedRef.current = false;
        setWsConnected(false);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.event === 'customer_activity') {
            setLivePing(
              `Live ping: ${msg.payload.customer_name} (${(msg.payload.tools_used || []).join(', ') || msg.payload.channel})`
            );
            void forceRefreshRef.current();
          } else if (msg.event === 'batch_rescue_update' || msg.event === 'trip_pass_updated' || msg.event === 'roster_updated') {
            setLivePing(`Live update: ${msg.payload.booking_id || msg.payload.slot_id || msg.payload.participant_id || 'board'} (${msg.payload.status || 'synced'})`);
            void forceRefreshRef.current();
          } else if (msg.event === 'new_user_message') {
            setLivePing(
              `New Live Chat from ${msg.payload.customer_name}: "${String(msg.payload.message?.content || '').slice(0, 60)}"`
            );
            void forceRefreshRef.current();
            if (activeSupportChatIdRef.current && msg.payload.chat_id === activeSupportChatIdRef.current) {
              api.adminGetChat(token, activeSupportChatIdRef.current).then(setActiveSupportChat).catch(() => {});
            }
          }
        } catch {
          // ignore malformed ws frame
        }
      };
    } catch {
      // ignore ws init failure in test environments
    }

    return () => {
      if (ws) ws.close();
      wsConnectedRef.current = false;
      setWsConnected(false);
    };
  }, [token]);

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

  const handleWhatsAppDispatch = async (triage: TriageItem) => {
    if (!token) return;
    setErrorMsg(null);
    const defaultNote = `Hi ${triage.customer_name}, OkGhumo Base Camp follow-up regarding ${triage.requested_activity}: ${triage.what_remains_unresolved || 'we are ready to assist you.'}`;
    try {
      const res = await api.sendOwnerWhatsApp(token, {
        triage_id: triage.triage_id,
        lead_id: triage.lead_id,
        to_phone: triage.customer_phone,
        text: defaultNote,
        template_name: 'operator_followup',
      });
      setBusyMsg(`DNC-safe WhatsApp follow-up dispatched to ${triage.customer_name} (${res.to_phone}).`);
      await fetchState();
      if (selectedLead) await openCustomer(triage.lead_id);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'WhatsApp dispatch failed');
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

  const handleCancelBatchRescue = async (slotId: string) => {
    if (!token) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Cancel trip ${slotId} due to weather and send Trip Pass rebooking links to all affected guests?`)
    ) {
      return;
    }
    setErrorMsg(null);
    setBusyMsg('Cancelling trip & sending Trip Pass rescue links...');
    try {
      const res = await api.cancelBatchRescue(token, slotId);
      setRescueLedger({ metrics: res.metrics, cases: res.cases });
      setActiveTab('rescue');
      setBusyMsg(`Batch ${slotId} cancelled — ${res.metrics.total_affected_bookings} Trip Passes & WhatsApp rescue alerts active.`);
      await fetchState();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Batch rescue cancellation failed');
      setBusyMsg(null);
    }
  };

  const handleSimulateRain = async () => {
    if (!token) return;
    setErrorMsg(null);
    try {
      const nextStatus = state?.operator?.river_status === 'OPEN' ? 'WARNING_HOLD' : 'OPEN';
      await api.toggleWeather(token, nextStatus);
      await fetchState();
      if (nextStatus === 'WARNING_HOLD') {
        await handlePreviewCancel('SLOT_RAFT_1500');
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Weather toggle failed');
    }
  };

  const handleExportCsv = async () => {
    if (!token) return;
    setErrorMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/dashboard/export-csv`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error(`Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'okghumo_daily_report.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'CSV export failed');
    }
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
      <>
        <section className="phero">
          <div className="wrap">
            <span className="eyebrow">OWNER CONSOLE · PROTECTED</span>
            <h1>
              OkGhumo <em>Owner</em> Console
            </h1>
            <p className="lead">
              Your business, bookings, customers, trips, and performance — all managed from one place.
            </p>
          </div>
        </section>

        <div className="wrap">
          <div className="panel" style={{ maxWidth: 480, margin: '0 auto 64px' }}>
            <h2 className="flex items-center gap-2.5">
              <Lock className="w-5 h-5 text-[var(--sun)]" aria-hidden="true" />
              Owner Console Login
            </h2>
            <p className="text-sm muted mb-5">
              Sign in with base camp operator credentials to access live seat inventory, triage, and batch recovery.
            </p>

            <form onSubmit={handleLogin} className="space-y-4">
              <label className="field" htmlFor="owner-username">
                <span>Username</span>
                <input
                  id="owner-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Owner username"
                />
              </label>

              <label className="field" htmlFor="owner-password">
                <span>Password</span>
                <input
                  id="owner-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                />
              </label>

              {authError && (
                <div className="note err" role="alert">
                  {authError}
                </div>
              )}

              <button type="submit" className="btn sun block">
                Sign In
              </button>
            </form>
          </div>
        </div>
      </>
    );
  }

  const riverStatus = state?.operator?.river_status || 'OPEN';
  const riverPill = riverStatusBadge(riverStatus);
  const pendingGapsCount = state?.knowledge_gaps.filter((g) => g.status === 'PENDING').length || 0;
  const unreadChatsCount = supportChats.filter((c) => c.unread).length;

  return (
    <div className="cmd-shell wrap space-y-6">
      {/* Owner Console Header Bar */}
      <div className="panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="eyebrow">OWNER CONSOLE</span>
            <h2 className="!text-xl !mb-0 font-bold tracking-tight">Owner Console</h2>
            <span className="text-sm font-medium muted">
              · {state?.operator?.name || 'Ganga Rapids'}
            </span>
            <span className={riverPill.className} style={riverPill.style}>
              <span className="dot pulse" aria-hidden="true" />
              {riverStatus === 'OPEN' ? 'River Open · Safe to Launch' : riverStatus === 'WARNING_HOLD' ? 'Weather Hold' : 'Monsoon Closed'}
            </span>
            <span className="pill low text-[11px]" data-testid="synthetic-data-badge" title="All operator catalogs, slot counts, and bookings are synthetic per hackathon rules; problem discovery & Single Window compliance reflect real-world research.">
              Synthetic Demo Data
            </span>
            <span className="text-[11px] muted" data-testid="live-sync-status">
              {wsConnected ? 'Live sync connected' : 'Auto-refresh active'}
              {lastSyncedAt ? ` · Updated ${lastSyncedAt} IST` : ''}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="btn ghost sm"
              title="Download today's bookings and enquiries as a spreadsheet"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download Report
            </button>

            <button
              type="button"
              onClick={() => setShowDemoTools((v) => !v)}
              aria-expanded={showDemoTools}
              className={`chip${showDemoTools ? ' on' : ''}`}
              title="Open simulation & test buttons (Sample Day, Rain Alert, Reset Data)"
            >
              <Play className="w-3.5 h-3.5 text-[var(--sun)]" aria-hidden="true" />
              {showDemoTools ? 'Hide Demo Tools' : 'Demo & Test Tools'}
            </button>

            <button
              type="button"
              onClick={() => {
                sessionStorage.removeItem('okghumo_owner_token');
                setToken(null);
              }}
              className="btn ghost sm"
            >
              Sign Out
            </button>
          </div>
        </div>
        <p className="text-xs muted">
          Your business, bookings, customers, trips, and performance — all managed from one place.
        </p>

        <GlobalCommandSearch
          state={state}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onInspectCustomer={(leadId) => {
            if (!token) return;
            setSelectedTrip(null);
            api.customerDetail(token, leadId).then(setSelectedLead).catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Could not load guest profile'));
          }}
          onInspectTrip={(slot) => {
            setSelectedLead(null);
            setSelectedTrip(slot);
          }}
        />

        {showDemoTools && (
          <div className="pt-3 border-t border-[var(--line)] flex flex-wrap items-center gap-2" data-testid="demo-tools-bar">
            <span className="text-xs font-semibold uppercase tracking-[0.08em] muted mr-1">
              Simulation Controls:
            </span>
            <button
              type="button"
              onClick={handlePlayDemoScenario}
              disabled={demoRunning}
              className="btn sm"
              title="Runs a 5-step live sample day: holds, safety blocks & 3 PM trip rescue"
            >
              <Play className="w-3.5 h-3.5 text-[var(--sun)]" aria-hidden="true" />
              {demoRunning ? 'Running Sample Day...' : 'Run Sample Day'}
            </button>

            <button
              type="button"
              onClick={handleSimulateRain}
              className="btn sun sm"
              title="Toggle heavy rain warning to test weather holds"
            >
              <CloudRain className="w-3.5 h-3.5" aria-hidden="true" />
              {riverStatus === 'OPEN' ? 'Test Rain Alert' : 'Clear Rain Alert'}
            </button>

            <button
              type="button"
              onClick={() => handlePreviewCancel('SLOT_RAFT_1500')}
              className="btn sm"
              style={{ '--bg': 'var(--bad)', '--fg': '#fff' } as CSSProperties}
              title="Preview cancelling the 3 PM rafting trip and moving guests"
            >
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              Cancel 3 PM Trip
            </button>

            <button
              type="button"
              onClick={handleReset}
              className="btn ghost sm"
              title="Restore sample bookings and seats to starting state"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reset Data
            </button>
          </div>
        )}
      </div>

      {livePing && (
        <div className="note warn flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{livePing}</span>
          <button
            type="button"
            onClick={() => setLivePing(null)}
            className="link-u text-xs font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {busyMsg && (
        <div className="note ok font-medium flex flex-wrap items-center justify-between gap-2">
          <span>{busyMsg}</span>
          <button type="button" onClick={() => setBusyMsg(null)} className="link-u text-xs font-semibold">
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="note err font-medium flex flex-wrap items-center justify-between gap-2" role="alert">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="link-u text-xs font-semibold">
            Dismiss
          </button>
        </div>
      )}

      {!state && (
        <div className="panel text-sm muted">
          Loading Owner Console data…
        </div>
      )}

      {/* Interactive Business Overview Metrics */}
      {state && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {[
            {
              label: 'Confirmed Bookings',
              val: state.metrics.confirmed_bookings,
              sub: `₹${(state.customers_summary?.total_confirmed_revenue_inr ?? 0).toLocaleString('en-IN')} booking value →`,
              color: 'var(--ok)',
              tab: 'bookings' as CommandTab,
            },
            {
              label: 'Calls Needed',
              val: state.metrics.needs_owner_call,
              sub: 'Guests awaiting callback →',
              color: 'var(--bad)',
              tab: 'promises' as CommandTab,
            },
            {
              label: 'Seat Occupancy',
              val: `${state.metrics.seats_filled_pct}%`,
              sub: `${state.slots.reduce((a, s) => a + (s.status === 'OPEN' ? s.available : 0), 0)} seats free →`,
              color: 'var(--ink)',
              tab: 'operations' as CommandTab,
            },
            {
              label: 'Temporary Holds',
              val: state.metrics.active_holds,
              sub: 'Active 15m holds →',
              color: 'var(--sun-ink)',
              tab: 'promises' as CommandTab,
            },
            {
              label: 'Customer Enquiries',
              val: state.metrics.total_enquiries,
              sub: `${state.conversion_funnel?.conversion_rate_pct ?? 0}% conv. rate →`,
              color: 'var(--ink)',
              tab: 'analytics' as CommandTab,
            },
            {
              label: 'Handled by Oki',
              val: state.metrics.auto_handled,
              sub: 'AI-handled interactions →',
              color: 'var(--ok)',
              tab: 'channels' as CommandTab,
            },
            {
              label: 'Safety Reviews',
              val: state.metrics.safety_blocked,
              sub: 'Needs human review →',
              color: 'var(--sun-ink)',
              tab: 'roster' as CommandTab,
            },
          ].map((m) => (
            <button
              key={m.label}
              type="button"
              onClick={() => setActiveTab(m.tab)}
              className="text-left transition-transform hover:-translate-y-0.5 cursor-pointer"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--line-2)',
                borderRadius: 18,
                padding: 16,
              }}
            >
              <div className="text-xs font-medium muted">{m.label}</div>
              <div
                className="text-2xl font-bold mt-1"
                style={{ letterSpacing: '-0.04em', color: m.color }}
              >
                {m.val}
              </div>
              <div className="text-[11px] muted mt-1">{m.sub}</div>
            </button>
          ))}
        </div>
      )}

      {/* Grouped Primary Navigation (7 sections) + Contextual Secondary Sub-tabs */}
      {(() => {
        const opsBadge = (promiseBoard?.summary.pending_callbacks ?? 0) + (rescueLedger?.metrics.pending_cases_count ?? 0);
        const commBadge = unreadChatsCount;
        const aiBadge = pendingGapsCount;
        const primaryGroup =
          activeTab === 'overview'
            ? 'overview'
            : activeTab === 'analytics'
              ? 'analytics'
              : activeTab === 'bookings'
                ? 'bookings'
                : activeTab === 'operations' || activeTab === 'promises' || activeTab === 'rescue'
                  ? 'operations_group'
                  : activeTab === 'roster'
                    ? 'customers_group'
                    : activeTab === 'channels' || activeTab === 'live_chat'
                      ? 'comm_group'
                      : 'ai_group';

        return (
          <div className="space-y-2">
            <div className="tabs" role="tablist" aria-label="Owner Console sections">
              {[
                { id: 'overview', label: 'Overview', target: 'overview' as CommandTab },
                { id: 'analytics', label: 'Growth & Profit', target: 'analytics' as CommandTab },
                { id: 'bookings', label: `Bookings (${(state?.all_bookings || state?.bookings || []).length})`, target: 'bookings' as CommandTab },
                { id: 'operations_group', label: `Operations${opsBadge > 0 ? ` (${opsBadge})` : ''}`, target: (activeTab === 'promises' || activeTab === 'rescue' ? activeTab : 'operations') as CommandTab },
                { id: 'customers_group', label: `Customers (${rosterItems.length})`, target: 'roster' as CommandTab },
                { id: 'comm_group', label: `Communication${commBadge > 0 ? ` (${commBadge} new)` : ''}`, target: (activeTab === 'live_chat' ? 'live_chat' : 'channels') as CommandTab },
                { id: 'ai_group', label: `AI Management${aiBadge > 0 ? ` (${aiBadge})` : ''}`, target: (activeTab === 'claims' || activeTab === 'calculator' ? activeTab : 'gaps') as CommandTab },
              ].map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={primaryGroup === g.id}
                  onClick={() => setActiveTab(g.target)}
                >
                  {g.label}
                </button>
              ))}
            </div>

            {primaryGroup === 'operations_group' && (
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Operations sub-sections">
                {[
                  { id: 'operations' as CommandTab, label: 'Trips & Live Seats' },
                  { id: 'promises' as CommandTab, label: `To-Do & Promises (${promiseBoard?.summary.pending_callbacks ?? 0})` },
                  { id: 'rescue' as CommandTab, label: `Cancelled Trips & Rescue (${rescueLedger?.metrics.pending_cases_count ?? 0})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === sub.id}
                    onClick={() => setActiveTab(sub.id)}
                    className={`chip${activeTab === sub.id ? ' on' : ''}`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            )}

            {primaryGroup === 'comm_group' && (
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Communication sub-sections">
                {[
                  { id: 'channels' as CommandTab, label: 'Voice & WhatsApp' },
                  { id: 'live_chat' as CommandTab, label: `Support Messages (${unreadChatsCount > 0 ? `${unreadChatsCount} new` : supportChats.length})` },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === sub.id}
                    onClick={() => setActiveTab(sub.id)}
                    className={`chip${activeTab === sub.id ? ' on' : ''}`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            )}

            {primaryGroup === 'ai_group' && (
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="AI Management sub-sections">
                {[
                  { id: 'gaps' as CommandTab, label: `Teach AI Answers (${pendingGapsCount})` },
                  { id: 'claims' as CommandTab, label: 'AI Fact Check' },
                  { id: 'calculator' as CommandTab, label: 'Savings Calculator' },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === sub.id}
                    onClick={() => setActiveTab(sub.id)}
                    className={`chip${activeTab === sub.id ? ' on' : ''}`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      <div className="note text-sm flex flex-wrap items-center justify-between gap-2" data-testid="tab-helper-banner">
        <div>
          <strong>{TAB_HELP[activeTab].title}:</strong>{' '}
          <span className="muted">{TAB_HELP[activeTab].whatItDoes}</span>
        </div>
      </div>

      {activeTab === 'overview' && state && (
        <CommandCentreOverviewTab
          state={state}
          promiseBoard={promiseBoard}
          rescueLedger={rescueLedger}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onInspectCustomer={(leadId) => {
            if (!token) return;
            setSelectedTrip(null);
            api.customerDetail(token, leadId).then(setSelectedLead).catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Could not load guest profile'));
          }}
          onInspectTrip={(slot) => {
            setSelectedLead(null);
            setSelectedTrip(slot);
          }}
          onExportCsv={handleExportCsv}
        />
      )}

      {activeTab === 'analytics' && state && token && (
        <GrowthAnalyticsTab
          token={token}
          state={state}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onInspectTrip={(slot) => {
            setSelectedLead(null);
            setSelectedTrip(slot);
          }}
          onError={(msg) => setErrorMsg(msg)}
        />
      )}

      {activeTab === 'bookings' && state && (
        <BookingsDirectoryTab
          state={state}
          onInspectCustomer={(leadId) => {
            if (!token) return;
            setSelectedTrip(null);
            api.customerDetail(token, leadId).then(setSelectedLead).catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Could not load guest profile'));
          }}
          onInspectTrip={(slot) => {
            setSelectedLead(null);
            setSelectedTrip(slot);
          }}
        />
      )}

      {activeTab === 'channels' && state && (
        <VoiceAndWhatsAppTab
          state={state}
          rescueLedger={rescueLedger}
          onInspectCustomer={(leadId) => {
            if (!token) return;
            setSelectedTrip(null);
            api.customerDetail(token, leadId).then(setSelectedLead).catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Could not load guest profile'));
          }}
          onOpenSupportChat={() => setActiveTab('live_chat')}
        />
      )}

      {activeTab === 'promises' && (
        <div className="space-y-4" data-testid="promise-risk-board">
          {/* Today's Promise Ledger Consolidated Summary */}
          <div className="panel space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[22px] font-semibold">Today&apos;s To-Do &amp; Promise Board</h3>
                <p className="text-sm muted">
                  Guests waiting for callbacks, temporary seat holds to confirm, and safety checks to review.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'pending', label: 'Pending' },
                  { id: 'high_risk', label: 'High Risk' },
                  { id: 'callbacks', label: 'Callbacks' },
                  { id: 'safety', label: 'Safety' },
                  { id: 'holds', label: 'Holds' },
                  { id: 'resolved', label: 'Resolved' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`chip text-xs${promiseFilter === f.id ? ' on' : ''}`}
                    onClick={() => setPromiseFilter(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              {[
                { label: 'Promises Created', value: promiseBoard?.summary.promises_created ?? 0 },
                { label: 'Completed', value: promiseBoard?.summary.promises_completed ?? 0 },
                { label: 'Pending Callbacks', value: promiseBoard?.summary.pending_callbacks ?? 0 },
                { label: 'Group-Size Holds', value: promiseBoard?.summary.group_size_holds ?? 0 },
                { label: 'Safety Questions', value: promiseBoard?.summary.unresolved_safety_questions ?? 0 },
                {
                  label: 'Est. Revenue at Risk',
                  value: `₹${(promiseBoard?.summary.estimated_revenue_at_risk_inr ?? 0).toLocaleString('en-IN')}`,
                },
              ].map((m) => (
                <div key={m.label} className="card" style={{ padding: '12px 14px' }}>
                  <div style={{ fontSize: 11.5, opacity: 0.7, textTransform: 'uppercase' }}>{m.label}</div>
                  <div style={{ fontSize: 21, fontWeight: 700, marginTop: 2 }}>{m.value}</div>
                </div>
              ))}
            </div>
          </div>

          {/* A. Pending Callbacks & B. Group-Size Holds */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
            <div className="panel space-y-3">
              <h4 className="text-lg font-semibold">Pending Callbacks</h4>
              {(!promiseBoard || promiseBoard.pending_callbacks.length === 0) ? (
                <p className="text-sm muted">No pending callbacks in this filter.</p>
              ) : (
                promiseBoard.pending_callbacks.map((cb) => (
                  <div key={cb.id} className="card" style={{ padding: 14 }}>
                    <div className="flex items-center justify-between gap-2">
                      <strong>{cb.customer_name}</strong>
                      <span className="pill low">{cb.status}</span>
                    </div>
                    <div className="text-xs muted mt-1">{cb.phone} · {cb.activity} · Owner: {cb.promise_owner}</div>
                    <p className="text-sm mt-2">{cb.reason}</p>
                    <div className="flex flex-wrap gap-1.5 mt-3">
                      <button
                        type="button"
                        className="btn sun sm"
                        onClick={async () => {
                          if (!token) return;
                          setErrorMsg(null);
                          setBusyMsg(`Calling ${cb.customer_name} (${cb.phone})...`);
                          try {
                            if (cb.source === 'triage') {
                              await api.outboundOutcome(token, cb.id, 'REACHED', 'Operator initiated call from 8 PM Promise Board.');
                              setBusyMsg(`Call logged for ${cb.customer_name} (${cb.phone}).`);
                            } else {
                              await api.completePromise(token, cb.id);
                              setBusyMsg(`Marked callback for ${cb.customer_name} (${cb.phone}) completed.`);
                            }
                            await fetchState();
                          } catch (e) {
                            setBusyMsg(null);
                            setErrorMsg(e instanceof Error ? e.message : 'Call action failed');
                          }
                        }}
                      >
                        Call Now
                      </button>
                      <button
                        type="button"
                        className="btn ink sm"
                        onClick={async () => {
                          if (!token) return;
                          setErrorMsg(null);
                          try {
                            if (cb.source === 'triage') {
                              await api.resolveTriage(token, cb.id, 'Callback completed from 8 PM Promise Board');
                            } else {
                              await api.completePromise(token, cb.id);
                            }
                            setBusyMsg(`Marked callback for ${cb.customer_name} completed.`);
                            await fetchState();
                          } catch (e) {
                            setErrorMsg(e instanceof Error ? e.message : 'Failed to complete callback');
                          }
                        }}
                      >
                        Mark Completed
                      </button>
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => {
                          setActiveTab('rescue');
                          setBusyMsg(`Opened Batch Rescue Ledger to reschedule ${cb.customer_name}.`);
                        }}
                      >
                        Reschedule
                      </button>
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={async () => {
                          if (!token) return;
                          setErrorMsg(null);
                          try {
                            const detail = await api.customerDetail(token, cb.lead_id);
                            setSelectedLead(detail);
                            setActiveTab('operations');
                          } catch (e) {
                            setErrorMsg(e instanceof Error ? e.message : 'Could not load conversation');
                          }
                        }}
                      >
                        View Conversation
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="panel space-y-3">
              <h4 className="text-lg font-semibold">Group-Size Holds (Unconfirmed)</h4>
              {(!promiseBoard || promiseBoard.group_size_holds.length === 0) ? (
                <p className="text-sm muted">No active group-size holds awaiting confirmation.</p>
              ) : (
                promiseBoard.group_size_holds.map((h) => (
                  <div key={h.hold_id} className="card" style={{ padding: 14 }}>
                    <div className="flex items-center justify-between gap-2">
                      <strong>
                        {h.customer_name} (
                        {h.current_group_size !== h.requested_group_size
                          ? `${h.current_group_size} → ${h.requested_group_size} seats`
                          : `${h.requested_group_size} seats`}
                        )
                      </strong>
                      <span className="pill low">HOLD · ₹{h.estimated_revenue_inr.toLocaleString('en-IN')}</span>
                    </div>
                    <div className="text-xs muted mt-1">
                      {h.activity} · {h.batch_label} · {h.available_seats} live seats left
                    </div>
                    <div className="flex flex-wrap gap-1.5 mt-3">
                      <button
                        type="button"
                        className="btn sun sm"
                        onClick={() =>
                          token &&
                          api
                            .confirmHold(token, h.hold_id)
                            .then(() => {
                              setBusyMsg(`Confirmed hold ${h.hold_id} for ${h.customer_name}.`);
                              return fetchState();
                            })
                            .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Confirm hold failed'))
                        }
                      >
                        Confirm Booking
                      </button>
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() =>
                          token &&
                          api
                            .releaseHold(token, h.hold_id)
                            .then(() => {
                              setBusyMsg(`Released hold ${h.hold_id}.`);
                              return fetchState();
                            })
                            .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Release hold failed'))
                        }
                      >
                        Free Up Seats
                      </button>
                      <a
                        href={buildWhatsAppUrl(`Hi ${h.customer_name}, checking on your ${h.current_group_size}-seat hold for ${h.batch_label}.`, h.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn ink sm"
                      >
                        Contact Customer
                      </a>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* C. Health & Safety Alarms & D. Revenue at Risk */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
            <div className="panel space-y-3">
              <h4 className="text-lg font-semibold">Health &amp; Safety Alarms</h4>
              {(!promiseBoard || promiseBoard.safety_alarms.length === 0) ? (
                <p className="text-sm muted">No active safety alarms.</p>
              ) : (
                promiseBoard.safety_alarms.map((s) => (
                  <div key={s.screening_id} className="card" style={{ padding: 14 }}>
                    <div className="flex items-center justify-between gap-2">
                      <strong>{s.customer_name} · {s.issue_category}</strong>
                      <span className="pill" style={{ background: '#fee2e2', color: '#991b1b' }}>{s.severity}</span>
                    </div>
                    <div className="text-xs muted mt-1">{s.activity} · Status: {s.verification_status}</div>
                    <p className="text-sm mt-1.5">{s.reason}</p>
                    <div className="flex flex-wrap gap-1.5 mt-2.5">
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() =>
                          token &&
                          api
                            .handleSafetyAlarm(token, s.screening_id, 'REVIEW')
                            .then(() => {
                              setBusyMsg(`Marked ${s.customer_name} safety alarm in review.`);
                              return fetchState();
                            })
                            .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Review failed'))
                        }
                      >
                        Review
                      </button>
                      <button
                        type="button"
                        className="btn ink sm"
                        onClick={() =>
                          token &&
                          api
                            .handleSafetyAlarm(token, s.screening_id, 'RESOLVE')
                            .then(() => {
                              setBusyMsg(`Resolved safety alarm for ${s.customer_name}.`);
                              return fetchState();
                            })
                            .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Resolve failed'))
                        }
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        className="btn sun sm"
                        onClick={() =>
                          token &&
                          api
                            .handleSafetyAlarm(token, s.screening_id, 'ESCALATE')
                            .then(() => {
                              setBusyMsg(`Escalated safety alarm for ${s.customer_name}.`);
                              return fetchState();
                            })
                            .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Escalate failed'))
                        }
                      >
                        Escalate
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="panel space-y-3">
              <h4 className="text-lg font-semibold">Revenue at Risk Breakdown</h4>
              <div className="card" style={{ padding: 16 }}>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between"><span>Total Revenue at Risk</span><strong>₹{(promiseBoard?.revenue.total_revenue_at_risk_inr ?? 0).toLocaleString('en-IN')}</strong></div>
                  <div className="flex justify-between"><span>Pending Balance (10% Deposit Bookings)</span><strong>₹{(promiseBoard?.revenue.pending_booking_value_inr ?? 0).toLocaleString('en-IN')}</strong></div>
                  <div className="flex justify-between"><span>Cancelled Awaiting Resolution</span><strong>₹{(promiseBoard?.revenue.cancelled_awaiting_resolution_inr ?? 0).toLocaleString('en-IN')}</strong></div>
                  <div className="flex justify-between"><span>Unconfirmed Holds (Estimated)</span><strong>₹{(promiseBoard?.revenue.unconfirmed_hold_value_inr ?? 0).toLocaleString('en-IN')}</strong></div>
                  <div className="flex justify-between pt-2 border-t border-[var(--line)]"><span>Recovered Rescue Value</span><strong style={{ color: 'var(--ok)' }}>₹{(promiseBoard?.revenue.recovery_value_inr ?? 0).toLocaleString('en-IN')}</strong></div>
                  <div className="flex justify-between"><span>Confirmed Collected Revenue</span><strong style={{ color: 'var(--ok)' }}>₹{(promiseBoard?.revenue.confirmed_revenue_inr ?? 0).toLocaleString('en-IN')}</strong></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Batch Cancellation Preview & Execute Panel */}
      {previewJob && (
        <div
          className="panel space-y-4"
          style={{ border: '2px solid var(--bad)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold">
              Batch Cancellation Recovery — {previewJob.source_slot_label} (Preview v{previewJob.preview_version})
            </h3>
            <button
              type="button"
              onClick={() => setPreviewJob(null)}
              className="btn ghost sm"
            >
              Close
            </button>
          </div>

          <div className="space-y-2">
            {previewJob.plan.map((item) => (
              <div key={item.booking_id} className="rowcard text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{item.customer_name}</strong>
                  <span className="muted">
                    ({item.seats} seats · {item.booking_id})
                  </span>
                  {item.do_not_call && (
                    <span
                      className="pill"
                      style={{ background: '#f8dcd5', color: 'var(--bad)' }}
                    >
                      DNC
                    </span>
                  )}
                </div>

                <span
                  className={item.action === 'MOVE_WHOLE_GROUP' ? 'pill ok' : 'pill'}
                  style={
                    item.action === 'MOVE_WHOLE_GROUP'
                      ? undefined
                      : { background: '#f8dcd5', color: 'var(--bad)' }
                  }
                >
                  {item.action === 'MOVE_WHOLE_GROUP' ? `Move → ${item.target_slot_label}` : 'Needs Owner Call'}
                </span>
              </div>
            ))}
          </div>

          {!execResult ? (
            <div className="flex flex-wrap items-end gap-3 pt-1">
              <label className="field flex-1 min-w-[260px]">
                <span className="sr">Confirmation phrase</span>
                <input
                  type="text"
                  value={confirmInput}
                  onChange={(e) => setConfirmInput(e.target.value)}
                  placeholder={`Type: ${previewJob.exact_confirmation_phrase}`}
                />
              </label>
              <button
                type="button"
                onClick={handleExecuteCancel}
                className="btn sm"
                style={{ '--bg': 'var(--bad)', '--fg': '#fff' } as CSSProperties}
              >
                Execute Batch Recovery
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!token) return;
                  setErrorMsg(null);
                  try {
                    await api.stopReschedule(token, previewJob.job_id);
                    setPreviewJob(null);
                    setConfirmInput('');
                    setBusyMsg('Trip cancellation preview stopped. No guests were moved.');
                    await fetchState();
                  } catch (e) {
                    setErrorMsg(e instanceof Error ? e.message : 'Unable to stop cancellation preview');
                  }
                }}
                className="btn ghost sm"
              >
                Stop &amp; Cancel Preview
              </button>
            </div>
          ) : (
            <div className="note space-y-1.5">
              <div className="font-semibold">Execution Status: {execResult.status}</div>
              {execResult.results.map((r) => (
                <div key={r.booking_id}>
                  • {r.customer_name} ({r.seats} seats): <strong>{r.outcome}</strong>{' '}
                  {r.target_slot_label ? `→ ${r.target_slot_label}` : r.reason}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'operations' && state && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* SlotTracker + TriageFeed */}
          <div className="lg:col-span-2 space-y-6">
            <div className="panel space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[22px] font-semibold">Today&apos;s Trips &amp; Live Seats</h3>
                <span className="text-xs font-medium muted">Live 2s Polling · Backend Authoritative</span>
              </div>

              <table className="dep">
                <thead>
                  <tr>
                    <th>Trip &amp; Time</th>
                    <th>Total</th>
                    <th>Confirmed</th>
                    <th>Held (15m)</th>
                    <th>Free Seats</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {state.slots.map((s) => {
                    const occupiedPct =
                      s.capacity > 0
                        ? Math.round(((s.capacity - s.available) / s.capacity) * 100)
                        : 0;
                    const isLow = s.available > 0 && s.available <= 3;
                    const slotBadge = formatSlotStatus(s.status, s.available);

                    return (
                      <tr key={s.slot_id}>
                        <td data-l="Trip & Time">
                          <div className="font-semibold">{s.label}</div>
                          <div className={`seatbar${isLow ? ' low' : ''}`} aria-hidden="true">
                            <i style={{ width: `${occupiedPct}%` }} />
                          </div>
                        </td>
                        <td data-l="Total" className="muted">{s.capacity}</td>
                        <td data-l="Confirmed" className="muted">{s.confirmed_seats}</td>
                        <td data-l="Held (15m)" className="font-semibold" style={{ color: 'var(--sun-ink)' }}>
                          {s.held_seats}
                        </td>
                        <td data-l="Free Seats" className="font-semibold">{s.available}</td>
                        <td data-l="Status">
                          <span
                            className={`pill ${slotBadge.pillClass}`}
                            style={
                              slotBadge.pillClass === 'full'
                                ? { background: '#f8dcd5', color: 'var(--bad)' }
                                : undefined
                            }
                          >
                            {slotBadge.label}
                          </span>
                        </td>
                        <td data-l="Action" className="act" style={{ textAlign: 'right' }}>
                          {s.status === 'OPEN' && s.confirmed_seats > 0 && (
                            <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                onClick={() => handleCancelBatchRescue(s.slot_id)}
                                className="btn sun sm"
                                data-testid={`rescue-cancel-${s.slot_id}`}
                              >
                                Cancel Trip &amp; Move Guests
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePreviewCancel(s.slot_id)}
                                className="btn ghost sm"
                                style={{ color: 'var(--bad)', boxShadow: 'inset 0 0 0 1.5px var(--bad)' }}
                              >
                                Preview Plan
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="panel space-y-4">
              <h3 className="text-[22px] font-semibold">Guests Needing Help</h3>
              <div className="space-y-3">
                {state.triage_items.map((t) => (
                  <div
                    key={t.triage_id}
                    className="p-4 rounded-2xl border border-[var(--line)] space-y-2.5"
                    style={{ background: 'var(--paper)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openCustomer(t.lead_id)}
                        className="text-[15px] font-semibold link-u text-left flex items-center gap-2 bg-transparent border-0 p-0"
                      >
                        <span aria-hidden="true">
                          {t.group === 'AUTO_HANDLED' ? '🟢' : t.group === 'NEEDS_OWNER_CALL' ? '🟡' : '🔴'}
                        </span>
                        {t.customer_name} · {t.requested_activity}
                      </button>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={
                            t.group === 'NEEDS_OWNER_CALL'
                              ? 'pill low'
                              : t.group === 'AUTO_HANDLED'
                              ? 'pill ok'
                              : 'pill'
                          }
                          style={
                            t.group === 'SAFETY_BLOCKED'
                              ? { background: '#f8dcd5', color: 'var(--bad)' }
                              : undefined
                          }
                        >
                          {t.group}
                        </span>
                        <span className="pill full">{t.status}</span>
                      </div>
                    </div>

                    <p className="text-sm muted">{t.ai_summary}</p>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => token && api.assignTriage(token, t.triage_id, 'owner').then(fetchState)}
                        className="chip text-xs"
                      >
                        Assign to Owner
                      </button>
                      <button
                        type="button"
                        onClick={() => token && api.resolveTriage(token, t.triage_id, 'Resolved by owner').then(fetchState)}
                        className="chip on text-xs"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleWhatsAppDispatch(t)}
                        className="chip text-xs inline-flex items-center gap-1"
                        style={{ borderColor: '#1f7a4c', color: '#1f7a4c' }}
                        data-testid={`triage-whatsapp-${t.triage_id}`}
                      >
                        <WhatsAppIcon className="w-3 h-3" />
                        Send WhatsApp (DNC-Safe)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOutbound(t, 'REACHED')}
                        className="chip text-xs"
                      >
                        SIMULATED: Reached
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOutbound(t, 'NO_ANSWER')}
                        className="chip text-xs"
                      >
                        SIMULATED: No Answer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Sticky Customer Detail Panel */}
          <div className="pk-side panel">
            <h3 className="text-[22px] font-semibold">Customer Detail</h3>
            {!selectedLead ? (
              <p className="text-sm muted">
                Click any guest under Guests Needing Help to see their booking, safety checks, and message history.
              </p>
            ) : (
              (() => {
                const lead = selectedLead.lead as Record<string, unknown>;
                const holds = (selectedLead.active_holds as Array<Record<string, unknown>>) || [];
                const bookings = (selectedLead.bookings as Array<Record<string, unknown>>) || [];
                const screenings = (selectedLead.safety_screenings as Array<Record<string, unknown>>) || [];
                const timeline = (selectedLead.timeline as Array<Record<string, unknown>>) || [];
                return (
                  <div className="space-y-3.5 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-semibold">{String(lead.name)}</span>
                      {Boolean(lead.do_not_call) && (
                        <span
                          className="pill"
                          style={{ background: '#f8dcd5', color: 'var(--bad)' }}
                        >
                          <PhoneOff className="w-3 h-3" aria-hidden="true" /> DNC
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs muted">
                      <span>
                        {String(lead.phone)} · Lang: {String(lead.preferred_lang)}
                      </span>
                      <a
                        href={buildWhatsAppUrl(
                          `Hi ${String(lead.name)}, OkGhumo Base Camp reaching out regarding your Rishikesh inquiry.`,
                          String(lead.phone)
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="pill ok"
                      >
                        <WhatsAppIcon className="w-3 h-3" />
                        Open Chat
                      </a>
                    </div>

                    <div className="note text-xs">{String(lead.rolling_profile || '')}</div>

                    <div>
                      <div className="sum-row">
                        <span className="font-semibold">Bookings ({bookings.length})</span>
                        <span className="font-semibold">Holds ({holds.length})</span>
                      </div>
                      {bookings.map((b) => (
                        <div key={String(b.booking_id)} className="text-xs muted pt-1">
                          • {String(b.booking_id)}: {String(b.seats)} seats ({String(b.status)})
                        </div>
                      ))}
                    </div>

                    <div>
                      <div className="font-semibold mb-1">Safety Screenings ({screenings.length})</div>
                      {screenings.map((sc) => (
                        <div key={String(sc.screening_id)} className="text-xs muted">
                          • <strong>{String(sc.decision)}</strong>: {String(sc.reason)}
                        </div>
                      ))}
                    </div>

                    <div>
                      <div className="font-semibold mb-1.5">Interaction Timeline ({timeline.length})</div>
                      <div className="max-h-48 overflow-y-auto space-y-1.5">
                        {timeline.map((ev) => (
                          <div key={String(ev.event_id)} className="note !p-2.5 text-xs">
                            <strong>[{String(ev.actor)}]</strong> {String(ev.content)}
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

      {activeTab === 'live_chat' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Left: Active / Archived Support Chats List */}
          <div className="panel space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[20px] font-semibold">Support Chats</h3>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowArchivedChats(false);
                    setActiveSupportChat(null);
                  }}
                  className={`chip text-xs${!showArchivedChats ? ' on' : ''}`}
                >
                  Active
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowArchivedChats(true);
                    setActiveSupportChat(null);
                  }}
                  className={`chip text-xs${showArchivedChats ? ' on' : ''}`}
                >
                  Archived
                </button>
              </div>
            </div>

            {supportChats.length === 0 ? (
              <div className="empty text-sm">
                No {showArchivedChats ? 'archived' : 'active'} widget chats yet. Open the Oki chat bubble in the bottom corner to start one!
              </div>
            ) : (
              <div className="space-y-2.5">
                {supportChats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      if (!token) return;
                      api.adminGetChat(token, c.id).then((detail) => {
                        setActiveSupportChat(detail);
                        fetchState();
                      });
                    }}
                    className={`w-full text-left p-3.5 rounded-2xl border transition ${
                      activeSupportChat?.id === c.id
                        ? 'border-[var(--ink)] bg-[var(--paper-2)]'
                        : c.unread
                        ? 'border-[var(--sun)] bg-[var(--paper)]'
                        : 'border-[var(--line)] bg-[var(--paper)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-sm">{c.customer_name}</strong>
                      {c.unread && <span className="pill low !text-[10px]">Unread</span>}
                    </div>
                    <div className="text-xs muted truncate mt-1">
                      {c.last_message_sender === 'admin' ? 'You: ' : ''}
                      {c.last_message_preview || 'No messages'}
                    </div>
                    <div className="text-[11px] muted mt-1.5 flex items-center justify-between">
                      <span>{c.message_count} msgs</span>
                      <span>{c.ai_autopilot ? 'AI Autopilot ON' : 'Human Only'}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right: Live Conversation Thread & Reply */}
          <div className="lg:col-span-2 panel flex flex-col min-h-[520px]">
            {!activeSupportChat ? (
              <div className="empty my-auto">
                Select a visitor conversation on the left to view live history, toggle AI Autopilot, or reply directly as Base Camp Staff.
              </div>
            ) : (
              <>
                <div className="pb-3 mb-3 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-semibold">{activeSupportChat.customer_name}</h3>
                    <p className="text-xs muted">
                      {activeSupportChat.customer_phone} · Chat ID: {activeSupportChat.id}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!token) return;
                        const next = !activeSupportChat.ai_autopilot;
                        api.adminToggleAutopilot(token, activeSupportChat.id, next).then(() => {
                          setActiveSupportChat({ ...activeSupportChat, ai_autopilot: next });
                          fetchState();
                        });
                      }}
                      className={`chip text-xs${activeSupportChat.ai_autopilot ? ' on' : ''}`}
                    >
                      {activeSupportChat.ai_autopilot ? 'AI Autopilot: ON' : 'AI Autopilot: PAUSED'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!token) return;
                        const nextArch = !activeSupportChat.archived;
                        api.adminArchiveChat(token, activeSupportChat.id, nextArch).then(() => {
                          setActiveSupportChat(null);
                          fetchState();
                        });
                      }}
                      className="chip text-xs"
                    >
                      {activeSupportChat.archived ? 'Restore Chat' : 'Archive'}
                    </button>
                  </div>
                </div>

                <div className="flex-1 max-h-[360px] overflow-y-auto space-y-2.5 p-2">
                  {activeSupportChat.messages.map((m) => {
                    const isAdmin = m.sender_type === 'admin';
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}
                      >
                        <span className="text-[10px] uppercase muted mb-0.5 px-1">
                          {isAdmin
                            ? 'You (Operator)'
                            : m.sender_type === 'assistant'
                            ? 'Oki (AI)'
                            : activeSupportChat.customer_name}
                        </span>
                        <div
                          className="max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm"
                          style={
                            isAdmin
                              ? { background: 'var(--ink)', color: 'var(--paper)' }
                              : m.sender_type === 'assistant'
                              ? { background: 'var(--paper-2)', border: '1px solid var(--line)' }
                              : { background: 'var(--card)', border: '1.5px solid var(--sun)' }
                          }
                        >
                          <p className="whitespace-pre-wrap">{m.content}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <form
                  className="pt-3 mt-3 border-t border-[var(--line)] flex gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!token || !adminReplyInput.trim()) return;
                    const text = adminReplyInput.trim();
                    setErrorMsg(null);
                    try {
                      const res = await api.adminReplyChat(token, activeSupportChat.id, text, true);
                      setAdminReplyInput('');
                      setActiveSupportChat((prev) =>
                        prev
                          ? {
                              ...prev,
                              ai_autopilot: false,
                              messages: [...prev.messages, res.message],
                            }
                          : prev
                      );
                      await fetchState();
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'Failed to send reply');
                    }
                  }}
                >
                  <label className="field flex-1">
                    <span className="sr">Reply as operator</span>
                    <input
                      type="text"
                      value={adminReplyInput}
                      onChange={(e) => setAdminReplyInput(e.target.value)}
                      placeholder="Reply live to visitor (pauses AI autopilot automatically)…"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={!adminReplyInput.trim()}
                    className="btn sun sm"
                  >
                    Send Reply
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {(activeTab === 'gaps' || activeTab === 'claims' || activeTab === 'calculator') && state && (
        <OkiPerformanceOverview
          state={state}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onInspectCustomer={(leadId) => {
            if (!token) return;
            setSelectedTrip(null);
            api.customerDetail(token, leadId).then(setSelectedLead).catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Could not load guest profile'));
          }}
        />
      )}

      {activeTab === 'gaps' && state && (
        <div className="panel space-y-4" data-testid="rule-teaching-panel">
          <div>
            <h3 className="text-[22px] font-semibold">Teach AI New Answers</h3>
            <p className="text-sm muted">
              Questions the AI wasn&apos;t sure about. Type the right answer and click Approve so both Web Chat and WhatsApp use it right away.
            </p>
          </div>
          {state.knowledge_gaps.map((g) => (
            <div
              key={g.gap_id}
              className="p-4 rounded-2xl border border-[var(--line)] space-y-3"
              style={{ background: 'var(--paper)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[15px]">{g.question}</span>
                <span className={g.status === 'APPROVED' ? 'pill ok' : 'pill low'}>
                  {g.status} · {g.occurrence_count}x asked
                </span>
              </div>

              {g.status === 'PENDING' || String(g.status) === 'EXPERT_REVIEW' ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <select
                      aria-label="Rule category"
                      value={ruleCategoryDraft[g.gap_id] || 'operations'}
                      onChange={(e) => setRuleCategoryDraft((prev) => ({ ...prev, [g.gap_id]: e.target.value }))}
                      className="chip text-xs"
                    >
                      <option value="operations">Category: Operations</option>
                      <option value="safety">Category: Safety (Human Lock)</option>
                      <option value="pricing">Category: Pricing</option>
                      <option value="policy">Category: Policy</option>
                    </select>
                    <select
                      aria-label="Activity scope"
                      value={ruleScopeDraft[g.gap_id] || 'ALL'}
                      onChange={(e) => setRuleScopeDraft((prev) => ({ ...prev, [g.gap_id]: e.target.value }))}
                      className="chip text-xs"
                    >
                      <option value="ALL">Scope: All Activities</option>
                      <option value="ACT_RAFTING_16KM">16km River Rafting</option>
                      <option value="ACT_BUNGEE_83M">83m OG Bungee</option>
                      <option value="ACT_GIANT_SWING">113m Giant Swing</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <label className="field flex-1 min-w-[220px]">
                      <span className="sr">Proposed verified rule answer</span>
                      <input
                        type="text"
                        value={gapDrafts[g.gap_id] || ''}
                        onChange={(e) => setGapDrafts((prev) => ({ ...prev, [g.gap_id]: e.target.value }))}
                        placeholder="Edit & approve verified rule answer..."
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        if (!token) return;
                        const draft = gapDrafts[g.gap_id]?.trim();
                        if (!draft) {
                          setErrorMsg('Please enter an approved rule answer before saving.');
                          return;
                        }
                        setErrorMsg(null);
                        api
                          .teachRule(token, {
                            gap_id: g.gap_id,
                            title: g.question,
                            content: draft,
                            category: ruleCategoryDraft[g.gap_id] || 'operations',
                            activity_scope: ruleScopeDraft[g.gap_id] || 'ALL',
                            action: 'APPROVE',
                            overwrite_conflict: true,
                          })
                          .then(() => {
                            setBusyMsg(`Approved & saved new verified rule for "${g.question.slice(0, 48)}".`);
                            return fetchState();
                          })
                          .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Rule approval failed'));
                      }}
                      className="btn sun sm"
                    >
                      Approve &amp; Save as New Rule
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        token &&
                        api
                          .teachRule(token, {
                            gap_id: g.gap_id,
                            title: g.question,
                            content: gapDrafts[g.gap_id] || g.question,
                            action: 'EXPERT_REVIEW',
                          })
                          .then(fetchState)
                      }
                      className="btn ghost sm"
                    >
                      Expert Review
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        token &&
                        api
                          .teachRule(token, {
                            gap_id: g.gap_id,
                            title: g.question,
                            content: gapDrafts[g.gap_id] || g.question,
                            action: 'REJECT',
                          })
                          .then(fetchState)
                      }
                      className="btn ghost sm"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ) : (g.status as string) === 'REJECTED' ? (
                <div className="note err text-xs">Rejected — not saved as an AI rule.</div>
              ) : (
                <div className="note ok text-xs">Approved Rule Answer: {g.draft_answer}</div>
              )}
            </div>
          ))}

          {state.approved_faqs.length > 0 && (
            <div className="pt-4 border-t border-[var(--line)] space-y-2">
              <h4 className="text-base font-semibold">Saved FAQ Answers ({state.approved_faqs.length})</h4>
              {state.approved_faqs.map((faq) => (
                <div key={faq.faq_id} className="card" style={{ padding: 12 }}>
                  <strong>{faq.question}</strong>
                  <p className="text-sm mt-1">{faq.answer}</p>
                </div>
              ))}
            </div>
          )}

          {promiseBoard && promiseBoard.verified_rules.length > 0 && (
            <div className="pt-4 border-t border-[var(--line)] space-y-2">
              <h4 className="text-base font-semibold">Active Versioned Rules ({promiseBoard.verified_rules.length})</h4>
              {promiseBoard.verified_rules.map((r) => (
                <div key={r.rule_id} className="card" style={{ padding: 12 }}>
                  <div className="flex justify-between items-center gap-2">
                    <strong>{r.title}</strong>
                    <span className="pill ok">{r.status} · v{r.version} · {r.category}</span>
                  </div>
                  <p className="text-sm mt-1">{r.content}</p>
                  <div className="text-xs muted mt-1">Rule {r.rule_id} · Scope: {r.activity_scope} · Approved by {r.approved_by || 'owner'}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'claims' && state && (() => {
        const slotLabelMap = new Map(state.slots.map((s) => [s.slot_id, s.label]));
        const formatClaimText = (raw: string) =>
          raw.replace(/\bSLOT_[A-Z0-9_]+\b/g, (id) => slotLabelMap.get(id) || id);

        const seenClaims = new Set<string>();
        const dedupedClaims = state.claim_evidence.filter((c) => {
          const key = `${c.claim_category}:${c.evidence_ref}:${c.verification_status}`;
          if (c.evidence_ref && seenClaims.has(key)) return false;
          seenClaims.add(key);
          return true;
        });

        const flaggedCount = dedupedClaims.filter((c) => c.verification_status !== 'VERIFIED').length;
        const verifiedCount = dedupedClaims.filter((c) => c.verification_status === 'VERIFIED').length;

        return (
        <div className="panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[22px] font-semibold flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[var(--sun)]" aria-hidden="true" />
                AI Fact Check — Every Price &amp; Seat Verified
              </h3>
              <p className="text-xs muted">
                Deduplicated by hold/booking reference so repeated checks do not clutter your audit log.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="pill ok">{verifiedCount} Verified</span>
              {flaggedCount > 0 && (
                <span className="pill" style={{ background: '#f8dcd5', color: 'var(--bad)' }}>
                  {flaggedCount} Flagged
                </span>
              )}
            </div>
          </div>

          {dedupedClaims.length === 0 ? (
            <div className="note text-sm muted">No AI claim records recorded yet.</div>
          ) : (
            <div className="space-y-3">
              {dedupedClaims.map((c) => (
                <div
                  key={c.claim_id}
                  className="p-4 rounded-2xl border border-[var(--line)] text-sm space-y-1.5"
                  style={{ background: 'var(--paper)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {c.claim_id} ({c.claim_category})
                    </span>
                    <span
                      className={
                        c.verification_status === 'VERIFIED'
                          ? 'pill ok'
                          : c.verification_status === 'UNSUPPORTED'
                          ? 'pill'
                          : 'pill low'
                      }
                      style={
                        c.verification_status === 'UNSUPPORTED'
                          ? { background: '#f8dcd5', color: 'var(--bad)' }
                          : undefined
                      }
                    >
                      {c.verification_status === 'VERIFIED' ? (
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-3 h-3" aria-hidden="true" />
                      )}
                      {c.verification_status}
                    </span>
                  </div>
                  <p>"{formatClaimText(c.claim_text)}"</p>
                  <p className="text-xs muted">
                    Evidence ({c.evidence_ref}): {c.verification_reason}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
        );
      })()}

      {activeTab === 'rescue' && (
        <div className="panel space-y-4" data-testid="batch-rescue-ledger">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[22px] font-semibold">Batch Rescue Ledger</h3>
              <p className="text-sm muted">
                Real-time recovery tracking across Trip Passes, WhatsApp delivery, and 9 AM rebookings.
              </p>
            </div>
            <button
              type="button"
              className="btn sun sm"
              onClick={() => handleCancelBatchRescue('SLOT_RAFT_1500')}
            >
              Trigger 3 PM River Rise Rescue
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
              gap: 10,
            }}
          >
            {[
              { label: 'Affected Bookings', value: rescueLedger?.metrics.total_affected_bookings ?? 0 },
              { label: 'Rebooked', value: rescueLedger?.metrics.rebooked_count ?? 0 },
              { label: 'Callbacks Requested', value: rescueLedger?.metrics.callback_requested_count ?? 0 },
              { label: 'No Response', value: rescueLedger?.metrics.no_response_count ?? 0 },
              { label: 'WA Failed', value: rescueLedger?.metrics.delivery_failed_count ?? 0 },
              { label: 'Seats Recovered', value: rescueLedger?.metrics.seats_recovered ?? 0 },
              { label: 'Pending Cases', value: rescueLedger?.metrics.pending_cases_count ?? 0 },
              { label: 'Revenue at Risk', value: `₹${(rescueLedger?.metrics.revenue_at_risk_inr ?? 0).toLocaleString('en-IN')}` },
            ].map((m) => (
              <div key={m.label} className="card" style={{ padding: '12px 14px' }}>
                <div style={{ fontSize: 11.5, opacity: 0.7, textTransform: 'uppercase' }}>{m.label}</div>
                <div style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>{m.value}</div>
              </div>
            ))}
          </div>

          {!rescueLedger || rescueLedger.cases.length === 0 ? (
            <p className="text-sm muted">
              No batch rescue cases active yet. Click <strong>Cancel Batch & Rescue</strong> on any open batch (e.g. 3 PM Rafting) to trigger live Trip Pass & WhatsApp rescue.
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="dep">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Batch / Seats</th>
                    <th>Rescue Status</th>
                    <th>WhatsApp</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rescueLedger.cases.map((c) => {
                    const rescueBadge = formatRescueStatus(c.status);
                    const openSlots = (state?.slots || []).filter(
                      (s) => s.status === 'OPEN' && s.slot_id !== c.source_slot_id
                    );
                    const defaultTarget =
                      openSlots.find((s) => s.available >= c.seats)?.slot_id ||
                      openSlots[0]?.slot_id ||
                      'SLOT_RAFT_SUN_0900';
                    const chosenTarget = rescueTargets[c.rescue_id] || defaultTarget;

                    return (
                    <tr key={c.rescue_id}>
                      <td data-l="Guest">
                        <strong>{c.customer_name}</strong>
                        <div className="text-xs muted">{c.booking_id} · {c.masked_phone}</div>
                      </td>
                      <td data-l="Trip">
                        <div>{c.source_slot_label}</div>
                        <div className="text-xs muted">
                          {c.seats} seats · ₹{c.revenue_inr.toLocaleString('en-IN')}
                          {c.rebooked_slot_label ? ` → ${c.rebooked_slot_label}` : ''}
                        </div>
                      </td>
                      <td data-l="Status">
                        <span className={`pill ${rescueBadge.pillClass}`}>
                          {rescueBadge.label}
                        </span>
                      </td>
                      <td data-l="WhatsApp">
                        <span className={c.whatsapp_status === 'DELIVERY_FAILED' ? 'pill' : 'pill ok'}>
                          {c.whatsapp_status === 'DELIVERY_FAILED' ? 'Failed' : c.whatsapp_status}
                        </span>
                      </td>
                      <td data-l="Actions" className="act" style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
                          <a
                            href={`?trip_pass=${encodeURIComponent(c.pass_token)}`}
                            className="btn ghost sm"
                          >
                            Trip Pass
                          </a>
                          {!c.do_not_call && (
                            <button
                              type="button"
                              className="btn ghost sm"
                              onClick={async () => {
                                if (!token) return;
                                setErrorMsg(null);
                                try {
                                  await api.callRescueCustomer(token, c.rescue_id);
                                  setBusyMsg(`Call logged for ${c.customer_name} (${c.customer_phone}).`);
                                  await fetchState();
                                } catch (e) {
                                  setErrorMsg(e instanceof Error ? e.message : 'Unable to log call');
                                }
                              }}
                            >
                              Log Call
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn ghost sm"
                            onClick={async () => {
                              if (!token) return;
                              setErrorMsg(null);
                              try {
                                await api.resendRescueWhatsapp(token, c.rescue_id);
                                setBusyMsg(`WhatsApp update resent to ${c.customer_name}.`);
                                await fetchState();
                              } catch (e) {
                                setErrorMsg(e instanceof Error ? e.message : 'Failed to resend WhatsApp');
                              }
                            }}
                          >
                            Resend WhatsApp
                          </button>
                          {c.status !== 'REBOOKED' && openSlots.length > 0 && (
                            <>
                              <select
                                aria-label={`Choose new trip for ${c.customer_name}`}
                                value={chosenTarget}
                                onChange={(e) =>
                                  setRescueTargets((prev) => ({ ...prev, [c.rescue_id]: e.target.value }))
                                }
                                className="chip text-xs"
                              >
                                {openSlots.map((s) => (
                                  <option key={s.slot_id} value={s.slot_id} disabled={s.available < c.seats}>
                                    {s.label} ({s.available} free){s.available < c.seats ? ' — too small' : ''}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className="btn sun sm"
                                onClick={async () => {
                                  if (!token) return;
                                  setErrorMsg(null);
                                  try {
                                    await api.manualRebookRescue(token, c.rescue_id, chosenTarget);
                                    setBusyMsg(`Moved ${c.customer_name} (${c.seats} seats) to new trip.`);
                                    await fetchState();
                                  } catch (e) {
                                    setErrorMsg(e instanceof Error ? e.message : 'Move failed');
                                  }
                                }}
                              >
                                Move Guest
                              </button>
                            </>
                          )}
                          {c.status === 'CALLBACK_REQUESTED' && (
                            <button
                              type="button"
                              className="btn ink sm"
                              onClick={async () => {
                                if (!token) return;
                                setErrorMsg(null);
                                try {
                                  await api.completeRescueCallback(token, c.rescue_id);
                                  setBusyMsg(`Callback completed for ${c.customer_name}.`);
                                  await fetchState();
                                } catch (e) {
                                  setErrorMsg(e instanceof Error ? e.message : 'Failed to complete callback');
                                }
                              }}
                            >
                              Mark Done
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'roster' && (
        <div className="panel space-y-4" data-testid="river-safety-roster">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[22px] font-semibold">River Safety Roster</h3>
              <p className="text-sm muted">
                Guide check-in roster grouped by batch. Restricted &amp; Pending Review participants cannot be checked in.
              </p>
            </div>
            <select
              aria-label="Filter roster by batch"
              value={rosterSlotFilter}
              onChange={(e) => setRosterSlotFilter(e.target.value)}
              className="chip text-xs"
            >
              <option value="">All Batches</option>
              {(state?.slots || []).map((s) => (
                <option key={s.slot_id} value={s.slot_id}>{s.label}</option>
              ))}
            </select>
          </div>

          {rosterItems.length === 0 ? (
            <p className="text-sm muted">No active Group Passport participants found for this batch.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="dep">
                <thead>
                  <tr>
                    <th>Participant</th>
                    <th>Batch / Age / Weight</th>
                    <th>Passport &amp; Safety</th>
                    <th>Check-In</th>
                    <th style={{ textAlign: 'right' }}>Guide Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rosterItems.map((p) => {
                    const safetyBadge = formatSafetyClearance(p.eligibility_status);
                    return (
                    <tr key={p.participant_id}>
                      <td data-l="Guest">
                        <strong>#{p.slot_index} {p.name}</strong>
                        <div className="text-xs muted">{p.booking_id} · Owner: {p.booking_owner_name}</div>
                      </td>
                      <td data-l="Trip & Details">
                        <div>{p.batch_label}</div>
                        <div className="text-xs muted">
                          {p.age ? `${p.age} yrs` : 'Age —'} · {p.weight_kg ? `${p.weight_kg} kg` : 'Weight —'} · Consent: {p.consent_given ? 'Yes' : 'No'}
                        </div>
                        {p.medical_flags.length > 0 && (
                          <div className="text-xs" style={{ color: 'var(--bad)' }}>Flags: {p.medical_flags.join(', ')}</div>
                        )}
                      </td>
                      <td data-l="Safety Status">
                        <span
                          className={`pill ${safetyBadge.pillClass}`}
                          style={safetyBadge.isBad ? { background: '#f8dcd5', color: 'var(--bad)' } : undefined}
                        >
                          {safetyBadge.label}
                        </span>
                        <div className="text-xs muted mt-0.5">{p.passport_status}</div>
                      </td>
                      <td data-l="Check-In">
                        <span className={p.check_in_status === 'CHECKED_IN' ? 'pill ok' : 'pill low'}>
                          {formatCheckInStatus(p.check_in_status)}
                        </span>
                      </td>
                      <td data-l="Actions" className="act" style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn sun sm"
                            title={p.eligibility_status !== 'CLEARED' ? 'Guest must be Cleared to Go before check-in' : 'Check this guest in'}
                            disabled={p.eligibility_status !== 'CLEARED' || p.check_in_status === 'CHECKED_IN'}
                            onClick={() =>
                              token &&
                              api
                                .checkInParticipant(token, p.participant_id)
                                .then(fetchState)
                                .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Check-in blocked'))
                            }
                          >
                            {p.check_in_status === 'CHECKED_IN' ? 'Checked In' : 'Check In'}
                          </button>
                          {p.eligibility_status === 'PENDING_REVIEW' && (
                            <button
                              type="button"
                              className="btn ink sm"
                              onClick={() =>
                                token &&
                                api
                                  .clearRosterReview(token, p.participant_id, 'Cleared after guide review')
                                  .then(fetchState)
                                  .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Clear failed'))
                              }
                            >
                              Approve After Check
                            </button>
                          )}
                          <a
                            href={buildWhatsAppUrl(`Hi ${p.booking_owner_name}, checking on safety passport for ${p.name} (${p.booking_id}).`, p.booking_owner_phone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn ghost sm"
                          >
                            Contact Owner
                          </a>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'calculator' && state && (
        <ImpactCalculator demoEnquiriesCount={state.metrics.total_enquiries} />
      )}

      <UniversalSlideOverDrawer
        selectedLead={selectedLead}
        selectedTrip={selectedTrip}
        state={state}
        onClose={() => {
          setSelectedLead(null);
          setSelectedTrip(null);
        }}
        onPreviewCancel={(slotId) => handlePreviewCancel(slotId)}
        onCancelRescue={(slotId) => handleCancelBatchRescue(slotId)}
        onOpenRosterForSlot={(slotId) => {
          setRosterSlotFilter(slotId);
          setActiveTab('roster');
        }}
        onInspectCustomer={(leadId) => {
          if (!token) return;
          setSelectedTrip(null);
          api.customerDetail(token, leadId).then(setSelectedLead).catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Could not load guest profile'));
        }}
      />
    </div>
  );
}
