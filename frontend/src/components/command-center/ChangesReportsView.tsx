import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudRain,
  Download,
  Phone,
  ShieldAlert,
  StopCircle,
} from 'lucide-react';
import {
  api,
  type DashboardState,
  type PromiseBoardResponse,
  type RescueLedgerResponse,
} from '../../api';
import type { Lang } from '../../i18n/commandCenterI18n';
import { WhatsAppIcon } from '../WhatsAppFloat';
import { buildWhatsAppUrl } from '../../utils/whatsapp';
import StatusBadge, { type StatusTone } from './StatusBadge';
import ConfirmActionModal from './ConfirmActionModal';

interface ChangesReportsViewProps {
  token: string;
  lang: Lang;
  state: DashboardState;
  promiseBoard: PromiseBoardResponse | null;
  rescueLedger: RescueLedgerResponse | null;
  onExportCsv: () => void;
  onChanged: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function mapRescueOutcome(status: string): { tone: StatusTone; label: string } {
  const s = status.toUpperCase();
  if (s === 'REBOOKED') return { tone: 'green', label: 'Booking rescheduled' };
  if (s === 'CALLBACK_REQUESTED') return { tone: 'yellow', label: 'Customer requested callback' };
  if (s === 'NOTIFIED') return { tone: 'green', label: 'Customer notified' };
  if (s === 'NO_RESPONSE' || s === 'DELIVERY_FAILED') return { tone: 'red', label: 'Customer did not respond' };
  return { tone: 'grey', label: 'Action still pending' };
}

export default function ChangesReportsView({
  token,
  lang,
  state,
  promiseBoard,
  rescueLedger,
  onExportCsv,
  onChanged,
  onNotify,
}: ChangesReportsViewProps) {
  const [selectedSlotId, setSelectedSlotId] = useState(
    () => state.slots.find((s) => s.slot_id === 'SLOT_RAFT_1500')?.slot_id || state.slots[0]?.slot_id || ''
  );
  const [previewJob, setPreviewJob] = useState<Awaited<ReturnType<typeof api.previewReschedule>> | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dailyReport, setDailyReport] = useState<Awaited<ReturnType<typeof api.getDailyReport>> | null>(null);

  useEffect(() => {
    api.getDailyReport(token).then(setDailyReport).catch(() => {});
  }, [token, state]);

  const riverStatus = state.operator?.river_status || 'OPEN';
  const selectedSlot = state.slots.find((s) => s.slot_id === selectedSlotId);

  const handlePreview = async () => {
    if (!selectedSlotId) return;
    setBusy(true);
    try {
      const res = await api.previewReschedule(
        token,
        selectedSlotId,
        riverStatus !== 'OPEN' ? 'Weather warning safety adjustment' : 'Operator schedule change'
      );
      setPreviewJob(res);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Could not preview schedule change', true);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmExecute = async () => {
    if (!previewJob) return;
    setBusy(true);
    try {
      await api.executeReschedule(
        token,
        previewJob.job_id,
        previewJob.preview_version,
        previewJob.exact_confirmation_phrase
      );
      setConfirmOpen(false);
      setPreviewJob(null);
      onNotify('Schedule changes confirmed and customer notifications queued.');
      onChanged();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Could not execute changes', true);
    } finally {
      setBusy(false);
    }
  };

  const handleStopJob = async () => {
    if (!previewJob) return;
    try {
      await api.stopReschedule(token, previewJob.job_id);
      setPreviewJob(null);
      onNotify('Batch recovery operation stopped safely.');
      onChanged();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Could not stop operation', true);
    }
  };

  const handleCompleteFollowup = async (promiseId: string) => {
    try {
      await api.resolvePromise(token, promiseId, 'Completed by operator');
      onNotify('Follow-up marked as completed.');
      onChanged();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Could not complete follow-up', true);
    }
  };

  const callbacks = promiseBoard?.pending_callbacks || [];
  const rescueCases = rescueLedger?.cases || [];

  return (
    <div className="space-y-8" data-testid="cc-changes-reports-view">
      {/* Weather & Changes Section (Module E) */}
      <section className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[24px] font-bold text-[#1a1d21] flex items-center gap-2.5">
              <CloudRain className="w-6 h-6 text-[#8a5700]" aria-hidden="true" />
              <span>{lang === 'hi' ? 'मौसम, बदलाव और रिकवरी' : 'Weather, Changes & Recovery'}</span>
            </h1>
            <p className="text-[16px] text-[#5c6470]">
              {lang === 'hi'
                ? 'किसी भी बैच को बदलने या रद्द करने से पहले प्रभावित ग्राहकों को देखें और पुष्टि करें।'
                : 'Review affected customers and preview alternative times before confirming any batch change.'}
            </p>
          </div>

          <StatusBadge
            tone={riverStatus === 'OPEN' ? 'green' : riverStatus === 'WARNING_HOLD' ? 'yellow' : 'red'}
            label={`River: ${riverStatus}`}
          />
        </div>

        {riverStatus !== 'OPEN' && (
          <div className="bg-[#fef6dc] border border-[#f4d786] rounded-2xl p-4 flex items-center gap-3 text-[#8a5700] text-[16px] font-semibold">
            <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>
              Weather Warning active — no automatic cancellations are performed without your explicit confirmation.
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-end gap-3">
          <label className="flex-1 min-w-[240px] space-y-1.5">
            <span className="text-[15px] font-semibold text-[#1a1d21]">Select Batch to Review</span>
            <select
              value={selectedSlotId}
              onChange={(e) => setSelectedSlotId(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-[#d0d7de] text-[16px] bg-white"
            >
              {state.slots.map((s) => (
                <option key={s.slot_id} value={s.slot_id}>
                  {s.label} — {s.activity_name || s.activity_id} ({s.confirmed_seats} guests)
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={handlePreview}
            disabled={busy || !selectedSlotId}
            className="px-5 py-3 rounded-xl bg-[#14643a] hover:bg-[#0f4f2d] text-white text-[16px] font-semibold cursor-pointer"
          >
            {busy ? 'Loading...' : 'Preview New Schedule'}
          </button>
        </div>

        {selectedSlot && (
          <div className="text-[15px] text-[#495057] bg-[#f8f9fa] rounded-xl p-3.5">
            Selected: <strong>{selectedSlot.label}</strong> ({selectedSlot.activity_name || selectedSlot.activity_id}) ·{' '}
            <strong>{selectedSlot.confirmed_seats}</strong> confirmed guests
          </div>
        )}

        {previewJob && (
          <div className="border-2 border-[#f4d786] bg-[#fffdf5] rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[20px] font-bold text-[#1a1d21]">
                Recovery Plan Preview ({previewJob.affected_bookings} bookings affected)
              </h2>
              <button
                type="button"
                onClick={handleStopJob}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#f5beba] bg-[#fdeceb] text-[#a61d14] text-[15px] font-semibold cursor-pointer"
              >
                <StopCircle className="w-4 h-4" aria-hidden="true" />
                <span>Stop Safely</span>
              </button>
            </div>

            <div className="text-[16px] text-[#495057]">
              Affected seats: <strong>{previewJob.affected_seats}</strong> · Proposed alternative:{' '}
              <strong>{previewJob.target_slot_id || 'Next available open batch'}</strong>
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className="px-5 py-3 rounded-xl bg-[#a61d14] hover:bg-[#88160f] text-white text-[16px] font-semibold cursor-pointer"
              >
                Confirm Changes &amp; Notify Customers
              </button>
            </div>
          </div>
        )}

        {/* Recovery Outcomes */}
        {rescueCases.length > 0 && (
          <div className="space-y-3 pt-2">
            <h3 className="text-[19px] font-bold text-[#1a1d21]">Customer Recovery Status</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {rescueCases.map((c) => {
                const out = mapRescueOutcome(c.status);
                return (
                  <div key={c.rescue_id} className="border border-[#e2e6ea] rounded-xl p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[17px] font-bold text-[#1a1d21]">{c.customer_name}</div>
                        <div className="text-[14px] text-[#5c6470]">{c.source_slot_label} · {c.seats} guests</div>
                      </div>
                      <StatusBadge tone={out.tone} label={out.label} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Follow-ups Section (Module F) */}
      <section className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-4">
        <h2 className="text-[22px] font-bold text-[#1a1d21]">
          {lang === 'hi' ? `बाकी फॉलो-अप (${callbacks.length})` : `Pending Follow-ups (${callbacks.length})`}
        </h2>

        {callbacks.length === 0 ? (
          <div className="text-[16px] text-[#5c6470]">No pending follow-ups right now.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {callbacks.map((cb) => (
              <div key={cb.id} className="border border-[#e2e6ea] rounded-2xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[18px] font-bold text-[#1a1d21]">{cb.customer_name}</div>
                    <div className="text-[15px] text-[#5c6470]">{cb.activity} · Owner: {cb.promise_owner}</div>
                  </div>
                  <StatusBadge tone="yellow" label={cb.status} />
                </div>
                <div className="text-[15px] text-[#495057]">{cb.reason}</div>
                <div className="flex flex-wrap gap-2">
                  {cb.phone && (
                    <a
                      href={`tel:${cb.phone}`}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#14643a] text-white text-[15px] font-semibold"
                    >
                      <Phone className="w-4 h-4" aria-hidden="true" />
                      <span>Call Now</span>
                    </a>
                  )}
                  {cb.phone && (
                    <a
                      href={buildWhatsAppUrl(`Namaste ${cb.customer_name}, following up on ${cb.activity}.`, cb.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#b7e2c8] bg-[#e8f6ee] text-[#14643a] text-[15px] font-semibold"
                    >
                      <WhatsAppIcon className="w-4 h-4" />
                      <span>Open WhatsApp</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => handleCompleteFollowup(cb.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#d0d7de] text-[15px] font-semibold cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4 text-[#14643a]" aria-hidden="true" />
                    <span>Mark Completed</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Daily Reports Section (Module F) */}
      <section className="bg-white rounded-2xl border border-[#e2e6ea] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[22px] font-bold text-[#1a1d21]">
              {lang === 'hi' ? 'दैनिक संचालन रिपोर्ट' : 'Daily Operational Report'}
            </h2>
            <p className="text-[16px] text-[#5c6470]">Summary of today&apos;s enquiries, bookings, cancellations, and recoveries.</p>
          </div>
          <button
            type="button"
            onClick={onExportCsv}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#14643a] hover:bg-[#0f4f2d] text-white text-[16px] font-semibold cursor-pointer"
          >
            <Download className="w-5 h-5" aria-hidden="true" />
            <span>{lang === 'hi' ? 'दैनिक रिपोर्ट डाउनलोड करें' : 'Download Daily Report'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Total Enquiries', val: dailyReport?.total_enquiries ?? state.metrics.total_enquiries },
            { label: 'Confirmed Bookings', val: dailyReport?.total_confirmed_bookings ?? state.metrics.confirmed_bookings },
            { label: 'Total Participants', val: dailyReport?.total_participants ?? state.slots.reduce((s, x) => s + x.confirmed_seats, 0) },
            { label: 'Cancellations', val: dailyReport?.cancellations ?? 0 },
            { label: 'Recovered Bookings', val: dailyReport?.recovered_bookings ?? rescueLedger?.metrics.rebooked_count ?? 0 },
            { label: 'Pending Issues', val: dailyReport?.pending_customer_issues ?? state.metrics.needs_owner_call },
          ].map((m) => (
            <div key={m.label} className="bg-[#f8f9fa] rounded-xl p-4 space-y-1">
              <div className="text-[14px] text-[#5c6470] font-semibold">{m.label}</div>
              <div className="text-[28px] font-bold text-[#1a1d21]">{m.val}</div>
            </div>
          ))}
        </div>
      </section>

      <ConfirmActionModal
        open={confirmOpen}
        title="Confirm Batch Schedule Change"
        description={
          previewJob
            ? `This will update ${previewJob.affected_bookings} booking(s) (${previewJob.affected_seats} guests) and send recovery notifications. Continue?`
            : ''
        }
        confirmLabel="Confirm Changes"
        busy={busy}
        onConfirm={handleConfirmExecute}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
