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
  type AdminSupportChatListItem,
  type DashboardState,
  type PromiseBoardResponse,
  type RescueLedgerResponse,
  type RiverRosterItem,
  type SupportChatState,
  type TriageItem,
} from '../api';
import ImpactCalculator from './ImpactCalculator';
import { WhatsAppIcon } from './WhatsAppFloat';
import { buildWhatsAppUrl } from '../utils/whatsapp';
import CommandShell from './command-center/CommandShell';
import TodayView from './command-center/TodayView';
import BookingsView from './command-center/BookingsView';
import CustomersView from './command-center/CustomersView';
import SafetyCheckInView from './command-center/SafetyCheckInView';
import ChangesReportsView from './command-center/ChangesReportsView';
import SettingsManagementView from './command-center/SettingsManagementView';
import type { Lang, PrimarySection } from '../i18n/commandCenterI18n';

type CommandTab = 'promises' | 'operations' | 'rescue' | 'roster' | 'live_chat' | 'gaps' | 'claims' | 'calculator';

function riverStatusBadge(status?: string): { className: string; style?: CSSProperties } {
  if (status === 'WARNING_HOLD') return { className: 'pill low' };
  if (status === 'MONSOON_CLOSED') {
    return { className: 'pill', style: { background: '#f8dcd5', color: 'var(--bad)' } };
  }
  return { className: 'pill ok' };
}

export default function CommandCenter() {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem('okghumo_owner_token'));
  const [username, setUsername] = useState('owner');
  const [password, setPassword] = useState('okghumo-demo-pass');
  const [authError, setAuthError] = useState<string | null>(null);

  const [state, setState] = useState<DashboardState | null>(null);
  const [selectedLead, setSelectedLead] = useState<Record<string, unknown> | null>(null);
  const [activeTab, setActiveTab] = useState<CommandTab>('promises');
  const [activeSection, setActiveSection] = useState<PrimarySection>('today');
  const [lang, setLang] = useState<Lang>('en');
  const [connectionLost, setConnectionLost] = useState(false);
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
  const activeSupportChatIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeSupportChatIdRef.current = activeSupportChat?.id ?? null;
  }, [activeSupportChat?.id]);

  const fetchState = useCallback(async () => {
    if (!token) return;
    try {
      const data = await api.dashboardState(token);
      setState(data);
      setConnectionLost(false);
      const chatsRes = await api.adminListChats(token, showArchivedChats).catch(() => ({ chats: [] }));
      setSupportChats(chatsRes.chats || []);
      const ledgerRes = await api.getRescueLedger(token).catch(() => null);
      if (ledgerRes) setRescueLedger(ledgerRes);
      const boardRes = await api.getPromiseBoard(token, promiseFilter).catch(() => null);
      if (boardRes) setPromiseBoard(boardRes);
      const rosterRes = await api.getRiverRoster(token, rosterSlotFilter || undefined).catch(() => null);
      if (rosterRes) setRosterItems(rosterRes.participants || []);
    } catch (e) {
      if (e instanceof Error && e.message.includes('401')) {
        sessionStorage.removeItem('okghumo_owner_token');
        setToken(null);
      } else {
        setConnectionLost(true);
      }
    }
  }, [token, showArchivedChats, promiseFilter, rosterSlotFilter]);

  useEffect(() => {
    fetchState();
    if (!token) return;
    const id = setInterval(fetchState, 2000);

    const wsBase = API_BASE
      ? API_BASE.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${wsBase}/api/ws/dashboard`, ['okghumo-owner', token]);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.event === 'customer_activity') {
            setLivePing(
              `Live ping: ${msg.payload.customer_name} (${(msg.payload.tools_used || []).join(', ') || msg.payload.channel})`
            );
            fetchState();
          } else if (msg.event === 'batch_rescue_update' || msg.event === 'trip_pass_updated') {
            setLivePing(`Rescue update: ${msg.payload.booking_id || msg.payload.slot_id || 'batch'} (${msg.payload.status || 'synced'})`);
            fetchState();
          } else if (msg.event === 'new_user_message') {
            setLivePing(
              `New Live Chat from ${msg.payload.customer_name}: "${String(msg.payload.message?.content || '').slice(0, 60)}"`
            );
            fetchState();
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

    const onOffline = () => setConnectionLost(true);
    const onOnline = () => {
      setConnectionLost(false);
      fetchState();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    return () => {
      clearInterval(id);
      if (ws) ws.close();
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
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
    setErrorMsg(null);
    setBusyMsg('Cancelling batch & triggering 1-Click Batch Rescue notifications...');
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
            <span className="eyebrow">Operator Desk · Protected</span>
            <h1>
              Saturday <em>Command</em> Center
            </h1>
            <p className="lead">
              Protected operational dashboard for Ganga Rapids Adventure Co.
            </p>
          </div>
        </section>

        <div className="wrap">
          <div className="panel" style={{ maxWidth: 480, margin: '0 auto 64px' }}>
            <h2 className="flex items-center gap-2.5">
              <Lock className="w-5 h-5 text-[var(--sun)]" aria-hidden="true" />
              Owner Command Center Login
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
  const pendingSafetyCount = rosterItems.filter((p) => p.eligibility_status === 'PENDING_REVIEW').length;
  const attentionCount =
    (promiseBoard?.pending_callbacks.length ?? 0) +
    pendingSafetyCount +
    (rescueLedger?.metrics.pending_cases_count ?? 0) +
    (riverStatus !== 'OPEN' ? 1 : 0);

  const handleNotify = useCallback((msg: string, isError = false) => {
    if (isError) {
      setErrorMsg(msg);
      setBusyMsg(null);
    } else {
      setBusyMsg(msg);
      setErrorMsg(null);
    }
  }, []);

  const handleSelectChat = useCallback(
    (chatId: string) => {
      if (!token) return;
      api
        .adminGetChat(token, chatId)
        .then(setActiveSupportChat)
        .catch(() => {});
    },
    [token]
  );

  const handleSelectSection = (section: PrimarySection) => {
    setActiveSection(section);
    if (section === 'bookings') setActiveTab('operations');
    else if (section === 'customers') setActiveTab('live_chat');
    else if (section === 'safety') setActiveTab('roster');
    else if (section === 'changes') setActiveTab('rescue');
    else if (section === 'settings') setActiveTab('gaps');
  };

  return (
    <CommandShell
      lang={lang}
      onToggleLang={() => setLang((prev) => (prev === 'en' ? 'hi' : 'en'))}
      activeSection={activeSection}
      onSelectSection={handleSelectSection}
      connectionLost={connectionLost}
      onRefresh={fetchState}
      onSignOut={() => {
        sessionStorage.removeItem('okghumo_owner_token');
        setToken(null);
      }}
      attentionCount={attentionCount}
      unreadChatsCount={unreadChatsCount}
    >
      {livePing && (
        <div className="note warn flex flex-wrap items-center justify-between gap-2 text-[16px]">
          <span className="font-medium">{livePing}</span>
          <button
            type="button"
            onClick={() => setLivePing(null)}
            className="link-u text-sm font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {busyMsg && <div className="note font-medium text-[16px]">{busyMsg}</div>}

      {errorMsg && (
        <div className="note err font-medium text-[16px]" role="alert">
          {errorMsg}
        </div>
      )}

      {/* 1. Today — Default Landing Dashboard */}
      {activeSection === 'today' && state && (
        <TodayView
          lang={lang}
          state={state}
          promiseBoard={promiseBoard}
          rescueLedger={rescueLedger}
          rosterItems={rosterItems}
          onNavigate={handleSelectSection}
        />
      )}

      {/* 2. Bookings */}
      {activeSection === 'bookings' && state && (
        <BookingsView
          token={token}
          lang={lang}
          slots={state.slots}
          onChanged={fetchState}
          onNotify={handleNotify}
        />
      )}

      {/* 3. Customers & Messages */}
      {activeSection === 'customers' && (
        <CustomersView
          token={token}
          lang={lang}
          chats={supportChats}
          activeChat={activeSupportChat}
          onSelectChat={handleSelectChat}
          onRefresh={fetchState}
          onNotify={handleNotify}
        />
      )}

      {/* 4. Safety & Check-in */}
      {activeSection === 'safety' && state && (
        <SafetyCheckInView
          token={token}
          lang={lang}
          slots={state.slots}
          participants={rosterItems}
          slotFilter={rosterSlotFilter}
          onChangeSlotFilter={setRosterSlotFilter}
          onChanged={fetchState}
          onNotify={handleNotify}
        />
      )}

      {/* 5. Changes & Reports */}
      {activeSection === 'changes' && state && (
        <ChangesReportsView
          token={token}
          lang={lang}
          state={state}
          promiseBoard={promiseBoard}
          rescueLedger={rescueLedger}
          onExportCsv={handleExportCsv}
          onChanged={fetchState}
          onNotify={handleNotify}
        />
      )}

      {/* 6. Restricted Management & Settings */}
      {activeSection === 'settings' && state && (
        <SettingsManagementView
          token={token}
          state={state}
          demoRunning={demoRunning}
          onPlayDemo={handlePlayDemoScenario}
          onSimulateRain={handleSimulateRain}
          onResetDemo={handleReset}
          onChanged={fetchState}
          onNotify={handleNotify}
        />
      )}
    </CommandShell>
  );
}
