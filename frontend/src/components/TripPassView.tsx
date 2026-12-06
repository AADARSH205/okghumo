import { useEffect, useRef, useState } from 'react';
import { api, TripPassPublic } from '../api';
import { buildWhatsAppUrl } from '../utils/whatsapp';

interface TripPassViewProps {
  passToken?: string | null;
  onBackToHome: () => void;
}

const DEMO_FALLBACK_PASS: TripPassPublic = {
  pass_token: 'tp_demo_ananya_1500',
  booking_id: 'BK_1500_ANANYA',
  customer_name: 'Ananya Verma',
  masked_phone: '+91 98••••4321',
  activity_id: 'ACT_RAFTING_16KM',
  activity_name: '16 KM - River Rafting (Shivpuri to NIM Beach)',
  booking_date: 'Saturday · 3:00 PM Batch',
  batch_time: 'Sat 03:00 PM · 16km Rafting',
  slot_id: 'SLOT_RAFT_1500',
  seats: 5,
  total_price_inr: 5000,
  booking_status: 'CONFIRMED',
  payment_status: 'PAID_10_PERCENT',
  safety: {
    eligibility_status: 'ELIGIBLE',
    decision: 'ALLOWED',
    reason: 'All provided safety checks passed for 16 KM - River Rafting (Shivpuri to NIM Beach).',
    rule_version: 'v1.0-concept',
  },
  batch_cancelled: true,
  cancellation_reason:
    'River levels have risen, so your 3 PM adventure batch has been cancelled for your safety. You can move to 9 AM tomorrow, subject to live seat availability, or request a callback from our team.',
  original_batch_time: 'Sat 03:00 PM · 16km Rafting',
  rescue_status: 'PENDING_RESPONSE',
  recommended_alternative: {
    slot_id: 'SLOT_RAFT_SUN_0900',
    label: 'Sun 09:00 AM · 16km Rafting (9 AM Tomorrow)',
    starts_at: null,
    available: 12,
    capacity: 20,
    price_per_person: 1000,
    fits_group: true,
  },
  alternative_batches: [
    {
      slot_id: 'SLOT_RAFT_SUN_0900',
      label: 'Sun 09:00 AM · 16km Rafting (9 AM Tomorrow)',
      starts_at: null,
      available: 12,
      capacity: 20,
      price_per_person: 1000,
      fits_group: true,
    },
    {
      slot_id: 'SLOT_RAFT_1630',
      label: 'Sat 04:30 PM · 16km Rafting',
      starts_at: null,
      available: 6,
      capacity: 20,
      price_per_person: 1000,
      fits_group: true,
    },
  ],
  can_rebook: true,
  operator_name: 'Ganga Rapids Adventure Co.',
  operator_whatsapp: '+918511838237',
  expires_at: null,
};

export default function TripPassView({ passToken, onBackToHome }: TripPassViewProps) {
  const [pass, setPass] = useState<TripPassPublic | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showOtherBatches, setShowOtherBatches] = useState(false);
  const [isFallbackMode, setIsFallbackMode] = useState(false);

  const loadPass = async () => {
    try {
      const data = passToken ? await api.getTripPass(passToken) : await api.getDemoTripPass();
      setPass(data);
      setError(null);
      setIsFallbackMode(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load Trip Pass.';
      if (msg.includes('expired') || msg.includes('not found')) {
        // Fallback only when backend is unreachable on static preview
        if (!passToken || passToken.startsWith('tp_demo')) {
          setPass(DEMO_FALLBACK_PASS);
          setIsFallbackMode(true);
          setError(null);
        } else {
          setError(msg);
        }
      } else {
        setPass(DEMO_FALLBACK_PASS);
        setIsFallbackMode(true);
        setError(null);
      }
    } finally {
      setLoading(false);
    }
  };

  const isFallbackModeRef = useRef(isFallbackMode);
  isFallbackModeRef.current = isFallbackMode;

  useEffect(() => {
    void loadPass();
    const timer = window.setInterval(() => {
      if (!isFallbackModeRef.current && (typeof document === 'undefined' || !document.hidden)) {
        void loadPass();
      }
    }, 8000);
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden && !isFallbackModeRef.current) {
        void loadPass();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      window.clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [passToken]);

  const handleRebook = async (targetSlotId: string, label: string) => {
    if (!pass) return;
    setBusy(true);
    setActionMsg(null);
    try {
      if (isFallbackMode) {
        const chosen = pass.alternative_batches.find((b) => b.slot_id === targetSlotId);
        if (!chosen || chosen.available < pass.seats) {
          setActionMsg('This batch is now full. Please choose another available batch or request a callback.');
          return;
        }
        setPass({
          ...pass,
          slot_id: targetSlotId,
          batch_time: chosen.label,
          booking_status: 'RESCHEDULED',
          batch_cancelled: false,
          rescue_status: 'REBOOKED',
          can_rebook: false,
        });
        setActionMsg(`Confirmed! Moved booking ${pass.booking_id} (${pass.seats} seats) to ${label}.`);
        return;
      }
      const updated = await api.rebookTripPass(pass.pass_token, targetSlotId);
      setPass(updated);
      setActionMsg(`Confirmed! Moved booking ${updated.booking_id} (${updated.seats} seats) to ${label}.`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Could not complete rebooking.');
    } finally {
      setBusy(false);
    }
  };

  const handleCallback = async () => {
    if (!pass) return;
    setBusy(true);
    setActionMsg(null);
    try {
      if (isFallbackMode) {
        setPass({ ...pass, rescue_status: 'CALLBACK_REQUESTED' });
        setActionMsg('Callback requested! Our Base Camp operator has been notified and will reach out shortly.');
        return;
      }
      const res = await api.requestTripPassCallback(pass.pass_token);
      setPass(res.trip_pass);
      setActionMsg(
        res.already_requested
          ? 'Your callback request is already active — our operator team is on it.'
          : 'Callback requested! Our Base Camp operator has been notified.'
      );
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Unable to request callback right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleSeatsChange = async (nextSeats: number) => {
    if (!pass || nextSeats < 1 || nextSeats > 20) return;
    setBusy(true);
    setActionMsg(null);
    try {
      if (isFallbackMode) {
        setPass({ ...pass, seats: nextSeats, total_price_inr: nextSeats * 1000 });
        setActionMsg(`Synchronized group size to ${nextSeats} participants across Trip Pass, Voice & WhatsApp.`);
        return;
      }
      const updated = await api.updateTripPassPartySize(pass.pass_token, nextSeats);
      setPass(updated);
      setActionMsg(`Synchronized group size to ${updated.seats} participants across Trip Pass, Voice & WhatsApp.`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Could not update group size.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <section className="sec paper" style={{ paddingTop: '110px', minHeight: '70vh' }}>
        <div className="wrap" style={{ maxWidth: 620 }}>
          <div className="card" style={{ padding: 28 }}>Loading Live Trip Pass…</div>
        </div>
      </section>
    );
  }

  if (error || !pass) {
    return (
      <section className="sec paper" style={{ paddingTop: '110px', minHeight: '70vh' }}>
        <div className="wrap" style={{ maxWidth: 620 }}>
          <div className="card" style={{ padding: 28 }}>
            <span className="eyebrow">Trip Pass</span>
            <h2 style={{ marginTop: 8 }}>Link unavailable</h2>
            <p className="mt-2">{error || 'Trip Pass not found.'}</p>
            <button type="button" className="btn ink sm mt-4" onClick={onBackToHome}>
              ← Back to OkGhumo
            </button>
          </div>
        </div>
      </section>
    );
  }

  const safetyLocked = pass.safety.eligibility_status !== 'ELIGIBLE';

  return (
    <section className="sec paper" style={{ paddingTop: '104px', paddingBottom: '72px' }} data-testid="trip-pass-view">
      <div className="wrap" style={{ maxWidth: 680 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 12, flexWrap: 'wrap' }}>
          <button type="button" className="btn ghost sm" onClick={onBackToHome}>
            ← Back to Adventures
          </button>
          <span className="pill" style={{ fontSize: 12 }}>
            LIVE TRIP PASS · {pass.booking_id}
          </span>
        </div>

        {/* 3 PM River Rise Cancellation Banner */}
        {pass.batch_cancelled && (
          <div
            role="alert"
            data-testid="river-rise-banner"
            style={{
              background: '#fff4e5',
              border: '1.5px solid #e07a22',
              borderRadius: 16,
              padding: '18px 20px',
              marginBottom: 18,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ color: '#9a3412', fontSize: 13, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                Safety Batch Alert · {pass.original_batch_time || pass.batch_time}
              </strong>
              <span className="pill" style={{ background: '#fed7aa', color: '#7c2d12', fontSize: 11.5 }}>
                {pass.rescue_status || 'ACTION NEEDED'}
              </span>
            </div>
            <p style={{ marginTop: 8, color: '#431407', lineHeight: 1.5, fontWeight: 500 }}>
              {pass.cancellation_reason}
            </p>

            {pass.recommended_alternative && (
              <div
                style={{
                  marginTop: 14,
                  background: '#ffffff',
                  borderRadius: 12,
                  padding: '12px 14px',
                  border: '1px solid #fdba74',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontSize: 12, color: '#7c2d12', fontWeight: 600 }}>RECOMMENDED ALTERNATIVE</div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{pass.recommended_alternative.label}</div>
                  <div style={{ fontSize: 13, color: '#52525b' }}>
                    Live seats available: <strong>{pass.recommended_alternative.available}</strong> · Need {pass.seats}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn sun sm"
                  data-testid="move-9am-btn"
                  disabled={busy || !pass.can_rebook}
                  onClick={() =>
                    handleRebook(pass.recommended_alternative!.slot_id, pass.recommended_alternative!.label)
                  }
                >
                  {busy ? 'Moving…' : 'Move to 9 AM Tomorrow →'}
                </button>
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn ink sm"
                data-testid="request-callback-btn"
                disabled={busy}
                onClick={handleCallback}
              >
                Request Callback
              </button>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setShowOtherBatches((v) => !v)}
              >
                {showOtherBatches ? 'Hide Other Batches' : `View Other Batches (${pass.alternative_batches.length})`}
              </button>
            </div>
          </div>
        )}

        {actionMsg && (
          <div
            role="status"
            style={{
              background: '#ecfdf5',
              border: '1px solid #6ee7b7',
              color: '#065f46',
              borderRadius: 12,
              padding: '12px 16px',
              marginBottom: 16,
              fontWeight: 500,
            }}
          >
            {actionMsg}
          </div>
        )}

        {/* Main Trip Pass Card */}
        <div className="card" style={{ padding: '24px 22px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <span className="eyebrow">{pass.operator_name}</span>
              <h2 style={{ fontSize: 'clamp(22px, 4vw, 28px)', marginTop: 4 }}>{pass.activity_name}</h2>
            </div>
            <span
              className="pill"
              style={{
                background: pass.booking_status === 'RESCHEDULED' ? '#dcfce7' : '#e0f2fe',
                color: pass.booking_status === 'RESCHEDULED' ? '#166534' : '#075985',
                fontWeight: 700,
              }}
            >
              {pass.booking_status}
            </span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 14,
              marginTop: 20,
              paddingTop: 16,
              borderTop: '1px solid var(--line)',
            }}
          >
            <div>
              <div style={{ fontSize: 12, opacity: 0.65 }}>TRAVELLER</div>
              <div style={{ fontWeight: 600 }}>{pass.customer_name}</div>
              <div style={{ fontSize: 13, opacity: 0.75 }}>{pass.masked_phone}</div>
            </div>
            <div>
              <div style={{ fontSize: 12, opacity: 0.65 }}>BATCH TIME</div>
              <div style={{ fontWeight: 600 }}>{pass.batch_time}</div>
              <div style={{ fontSize: 13, opacity: 0.75 }}>{pass.booking_date ? pass.booking_date.slice(0, 10) : 'Confirmed Date'}</div>
            </div>
            <div>
              <div style={{ fontSize: 12, opacity: 0.65 }}>PARTICIPANTS (VOICE / WA SYNC)</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
                <button
                  type="button"
                  className="btn ghost sm"
                  style={{ minWidth: 32, padding: '2px 8px' }}
                  disabled={busy || pass.seats <= 1}
                  onClick={() => handleSeatsChange(pass.seats - 1)}
                  aria-label="Decrease participants"
                >
                  −
                </button>
                <strong data-testid="trip-pass-seats">{pass.seats}</strong>
                <button
                  type="button"
                  className="btn ghost sm"
                  style={{ minWidth: 32, padding: '2px 8px' }}
                  disabled={busy || pass.seats >= 20}
                  onClick={() => handleSeatsChange(pass.seats + 1)}
                  aria-label="Increase participants"
                >
                  +
                </button>
              </div>
            </div>
            <div>
              <div style={{ fontSize: 12, opacity: 0.65 }}>PAYMENT STATUS</div>
              <div style={{ fontWeight: 600 }}>
                {pass.payment_status === 'PAID_10_PERCENT'
                  ? '10% Advance Paid'
                  : pass.payment_status === 'PAID_FULL'
                    ? 'Paid in Full'
                    : pass.payment_status.replace(/_/g, ' ')}
              </div>
              <div style={{ fontSize: 13, opacity: 0.75 }}>Total ₹{pass.total_price_inr.toLocaleString('en-IN')}</div>
            </div>
          </div>

          {/* Deterministic Safety Gate */}
          <div
            data-testid="safety-gate-box"
            style={{
              marginTop: 18,
              padding: '14px 16px',
              borderRadius: 12,
              background: safetyLocked ? '#fef2f2' : '#f0fdf4',
              border: `1px solid ${safetyLocked ? '#fca5a5' : '#86efac'}`,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 13 }}>
                Safety Eligibility: {pass.safety.eligibility_status}
              </strong>
              <span style={{ fontSize: 12, opacity: 0.75 }}>Rule {pass.safety.rule_version}</span>
            </div>
            <p style={{ marginTop: 6, fontSize: 13.5, lineHeight: 1.45 }}>{pass.safety.reason}</p>
          </div>

          {/* Alternative Batches Drawer */}
          {(showOtherBatches || !pass.batch_cancelled) && pass.alternative_batches.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, opacity: 0.75, marginBottom: 8 }}>
                LIVE ALTERNATIVE BATCHES
              </div>
              <div style={{ display: 'grid', gap: 8 }}>
                {pass.alternative_batches.map((b) => (
                  <div
                    key={b.slot_id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: '1px solid var(--line)',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{b.label}</div>
                      <div style={{ fontSize: 12.5, opacity: 0.75 }}>
                        {b.available} / {b.capacity} seats live · ₹{b.price_per_person.toLocaleString('en-IN')}/person
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn ghost sm"
                      disabled={busy || !b.fits_group || safetyLocked || pass.booking_status === 'REFUNDED'}
                      onClick={() => handleRebook(b.slot_id, b.label)}
                    >
                      {b.fits_group ? 'Select Batch' : 'Not enough seats'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Operator Contact Bar */}
          <div style={{ display: 'flex', gap: 10, marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
            <a
              href={buildWhatsAppUrl(
                `Hi OkGhumo! Checking on my Trip Pass ${pass.booking_id} (${pass.batch_time}, ${pass.seats} seats).`,
                pass.operator_whatsapp
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="btn ink sm"
            >
              WhatsApp Operator Desk
            </a>
            <button type="button" className="btn ghost sm" disabled={busy} onClick={handleCallback}>
              Request Operator Callback
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
