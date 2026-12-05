import { CheckCircle2, ShieldAlert, UserCheck } from 'lucide-react';
import { api, type RiverRosterItem, type SlotItem } from '../../api';
import type { Lang } from '../../i18n/commandCenterI18n';
import StatusBadge, { type StatusTone } from './StatusBadge';

interface SafetyCheckInViewProps {
  token: string;
  lang: Lang;
  slots: SlotItem[];
  participants: RiverRosterItem[];
  slotFilter: string;
  onChangeSlotFilter: (slotId: string) => void;
  onChanged: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export default function SafetyCheckInView({
  token,
  lang,
  slots,
  participants,
  slotFilter,
  onChangeSlotFilter,
  onChanged,
  onNotify,
}: SafetyCheckInViewProps) {
  const handleCheckIn = async (p: RiverRosterItem) => {
    if (p.eligibility_status !== 'CLEARED') return;
    try {
      await api.checkInParticipant(token, p.participant_id);
      onNotify(`${p.name} marked as arrived.`);
      onChanged();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Unable to check in participant', true);
    }
  };

  const handleClearReview = async (p: RiverRosterItem) => {
    try {
      await api.clearRosterReview(token, p.participant_id, 'Cleared after authorized review');
      onNotify(`${p.name} safety review cleared.`);
      onChanged();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Unable to clear safety review', true);
    }
  };

  const mapSafetyOutcome = (status: string): { tone: StatusTone; label: string } => {
    if (status === 'CLEARED') return { tone: 'green', label: 'CLEARED' };
    if (status === 'PENDING_REVIEW') return { tone: 'yellow', label: 'REVIEW REQUIRED' };
    return { tone: 'red', label: 'NOT CLEARED' };
  };

  return (
    <div className="space-y-6" data-testid="cc-safety-view">
      <div className="bg-white rounded-2xl border border-[#e2e6ea] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-bold text-[#1a1d21]">
            {lang === 'hi' ? 'सुरक्षा और चेक-इन' : 'Safety & Check-in'}
          </h1>
          <p className="text-[16px] text-[#5c6470]">
            {lang === 'hi'
              ? 'केवल CLEARED प्रतिभागियों को ही ट्रिप के लिए चेक-इन किया जा सकता है।'
              : 'Only CLEARED participants can be marked as arrived. Restricted or pending guests are blocked.'}
          </p>
        </div>

        <select
          value={slotFilter}
          onChange={(e) => onChangeSlotFilter(e.target.value)}
          aria-label="Filter participants by batch"
          className="px-4 py-3 rounded-xl border border-[#d0d7de] text-[16px] bg-white"
        >
          <option value="">{lang === 'hi' ? 'सभी बैच' : 'All Batches'}</option>
          {slots.map((s) => (
            <option key={s.slot_id} value={s.slot_id}>
              {s.label} — {s.activity_name || s.activity_id}
            </option>
          ))}
        </select>
      </div>

      {participants.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 text-[16px] text-[#5c6470]">
          {lang === 'hi' ? 'इस बैच में कोई प्रतिभागी नहीं है।' : 'No participants found for this batch.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {participants.map((p) => {
            const outcome = mapSafetyOutcome(p.eligibility_status);
            const arrived = p.check_in_status === 'CHECKED_IN';
            const canCheckIn = p.eligibility_status === 'CLEARED' && !arrived;

            return (
              <div key={p.participant_id} className="bg-white rounded-2xl border border-[#e2e6ea] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-[19px] font-bold text-[#1a1d21]">{p.name}</div>
                    <div className="text-[15px] text-[#5c6470]">
                      Booking {p.booking_id} · {p.batch_label}
                    </div>
                  </div>
                  <StatusBadge tone={outcome.tone} label={outcome.label} />
                </div>

                {p.safety_reason && (
                  <div className="text-[15px] text-[#495057] bg-[#f8f9fa] rounded-xl p-3">
                    {p.safety_reason}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  {arrived ? (
                    <StatusBadge tone="green" label={lang === 'hi' ? 'पहुंच चुके हैं' : 'Arrived'} />
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleCheckIn(p)}
                      disabled={!canCheckIn}
                      className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl text-[16px] font-semibold ${
                        canCheckIn
                          ? 'bg-[#14643a] hover:bg-[#0f4f2d] text-white cursor-pointer'
                          : 'bg-[#e9ecef] text-[#868e96] cursor-not-allowed'
                      }`}
                    >
                      <UserCheck className="w-5 h-5" aria-hidden="true" />
                      <span>{lang === 'hi' ? 'आगमन दर्ज करें' : 'Mark as Arrived'}</span>
                    </button>
                  )}

                  {p.eligibility_status === 'PENDING_REVIEW' && (
                    <button
                      type="button"
                      onClick={() => handleClearReview(p)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#f4d786] bg-[#fef6dc] text-[#8a5700] text-[15px] font-semibold cursor-pointer"
                    >
                      <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                      <span>{lang === 'hi' ? 'सुरक्षा स्वीकृत करें' : 'Approve Safety Review'}</span>
                    </button>
                  )}

                  {p.eligibility_status === 'CLEARED' && !arrived && (
                    <span className="inline-flex items-center gap-1 text-[14px] text-[#14643a] font-medium">
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      Ready for boarding
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
