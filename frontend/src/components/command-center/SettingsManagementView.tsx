import { useState } from 'react';
import { CheckCircle2, CloudRain, Lock, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, type DashboardState } from '../../api';
import ImpactCalculator from '../ImpactCalculator';
import StatusBadge from './StatusBadge';

interface SettingsManagementViewProps {
  token: string;
  state: DashboardState;
  demoRunning: boolean;
  onPlayDemo: () => void;
  onSimulateRain: () => void;
  onResetDemo: () => void;
  onChanged: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export default function SettingsManagementView({
  token,
  state,
  demoRunning,
  onPlayDemo,
  onSimulateRain,
  onResetDemo,
  onChanged,
  onNotify,
}: SettingsManagementViewProps) {
  const [subTab, setSubTab] = useState<'rules' | 'claims' | 'calculator'>('rules');
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const handleApproveGap = async (gapId: string, question: string) => {
    const answer = (drafts[gapId] || '').trim();
    if (!answer) {
      onNotify('Please enter an approved answer first.', true);
      return;
    }
    try {
      await api.approveGap(token, gapId, answer);
      onNotify(`Approved AI answer for "${question}".`);
      onChanged();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Could not approve answer', true);
    }
  };

  return (
    <div className="space-y-6" data-testid="cc-settings-view">
      {/* Restricted Header */}
      <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-bold text-[#1a1d21] flex items-center gap-2">
              <Lock className="w-6 h-6 text-[#495057]" aria-hidden="true" />
              <span>Management &amp; Settings</span>
            </h1>
            <p className="text-[16px] text-[#5c6470]">
              Restricted area for AI answer approvals, business rules, claim verification, and demo simulation.
            </p>
          </div>
          <StatusBadge tone="grey" label="Restricted: Owner / Manager" />
        </div>

        {/* Clearly Labeled Simulator Controls (PRD § 7: Never present simulated ops as real) */}
        <div className="bg-[#f8f9fa] border border-[#e2e6ea] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[15px] font-semibold text-[#495057]">
            Simulator Controls (Demo / Testing Only — not real customer actions)
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onPlayDemo}
              disabled={demoRunning}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1a1d21] text-white text-[15px] font-semibold cursor-pointer"
            >
              <Play className="w-4 h-4" aria-hidden="true" />
              <span>{demoRunning ? 'Running...' : 'Run Simulator'}</span>
            </button>
            <button
              type="button"
              onClick={onSimulateRain}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#f4d786] bg-[#fef6dc] text-[#8a5700] text-[15px] font-semibold cursor-pointer"
            >
              <CloudRain className="w-4 h-4" aria-hidden="true" />
              <span>{state.operator?.river_status === 'OPEN' ? 'Simulate Rain Warning' : 'Clear Weather'}</span>
            </button>
            <button
              type="button"
              onClick={onResetDemo}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#d0d7de] bg-white text-[15px] font-semibold cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Reset Demo Data</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'rules', label: `AI Answer Approvals (${state.knowledge_gaps.filter((g) => g.status === 'PENDING').length})` },
              { id: 'claims', label: `Claim Verification (${state.claim_evidence.length})` },
              { id: 'calculator', label: 'Impact Calculator' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-4 py-2.5 rounded-xl text-[16px] font-semibold cursor-pointer ${
                subTab === t.id ? 'bg-[#1a1d21] text-white' : 'bg-[#f1f3f5] text-[#1a1d21]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'rules' && (
        <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-4">
          <h2 className="text-[20px] font-bold text-[#1a1d21]">Unanswered Questions Waiting for Approval</h2>
          {state.knowledge_gaps.length === 0 ? (
            <p className="text-[16px] text-[#5c6470]">No pending questions.</p>
          ) : (
            <div className="space-y-4">
              {state.knowledge_gaps.map((g) => (
                <div key={g.gap_id} className="border border-[#e2e6ea] rounded-xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[17px] font-bold text-[#1a1d21]">{g.question}</div>
                    <StatusBadge tone={g.status === 'APPROVED' ? 'green' : 'yellow'} label={g.status} />
                  </div>
                  {g.status === 'PENDING' ? (
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={drafts[g.gap_id] ?? g.draft_answer ?? ''}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [g.gap_id]: e.target.value }))}
                        placeholder="Write approved answer for AI to use..."
                        className="flex-1 min-w-[240px] px-4 py-2.5 rounded-xl border border-[#d0d7de] text-[16px]"
                      />
                      <button
                        type="button"
                        onClick={() => handleApproveGap(g.gap_id, g.question)}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#14643a] text-white text-[15px] font-semibold cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                        <span>Approve Answer</span>
                      </button>
                    </div>
                  ) : (
                    <div className="text-[15px] text-[#495057]">{g.draft_answer}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'claims' && (
        <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-4">
          <h2 className="text-[20px] font-bold text-[#1a1d21] flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#14643a]" aria-hidden="true" />
            <span>AI Claim Verification Log</span>
          </h2>
          {state.claim_evidence.length === 0 ? (
            <p className="text-[16px] text-[#5c6470]">No claims recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {state.claim_evidence.map((c) => (
                <div key={c.claim_id} className="border border-[#e2e6ea] rounded-xl p-4 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[16px] font-semibold text-[#1a1d21]">{c.claim_text}</div>
                    <StatusBadge
                      tone={c.verification_status === 'VERIFIED' ? 'green' : c.verification_status === 'UNSUPPORTED' ? 'red' : 'yellow'}
                      label={c.verification_status}
                    />
                  </div>
                  <div className="text-[14px] text-[#5c6470]">{c.verification_reason}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'calculator' && (
        <ImpactCalculator demoEnquiriesCount={state.metrics.total_enquiries} />
      )}
    </div>
  );
}
