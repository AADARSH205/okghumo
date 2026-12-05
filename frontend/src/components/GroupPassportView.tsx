import { useEffect, useState } from 'react';
import { api, GroupPassportPublic } from '../api';

interface GroupPassportViewProps {
  passportToken?: string | null;
  onBackToHome: () => void;
}

const MEDICAL_OPTIONS = [
  { id: 'heart_condition', label: 'Heart-related condition' },
  { id: 'asthma_severe', label: 'Respiratory / Asthma' },
  { id: 'recent_injury', label: 'Recent injury / surgery' },
  { id: 'mobility_limit', label: 'Mobility limitation' },
  { id: 'pregnancy', label: 'Pregnancy' },
];

const DEMO_FALLBACK_PASSPORT: GroupPassportPublic = {
  passport_token: 'gp_demo_ananya_1500',
  booking_id: 'BK_1500_ANANYA',
  booking_status: 'CONFIRMED',
  activity_id: 'ACT_RAFTING_16KM',
  activity_name: '16 KM - River Rafting (Shivpuri to NIM Beach)',
  batch_label: 'Sat 03:00 PM',
  group_size: 5,
  submitted_count: 1,
  cleared_count: 1,
  pending_review_count: 0,
  restricted_count: 0,
  privacy_notice:
    'Your safety responses are used strictly for activity eligibility & river-side safety preparation and are never shared publicly.',
  participants: [
    {
      slot_index: 1,
      name: 'Ananya Verma',
      age: 27,
      weight_kg: 58,
      consent_given: true,
      passport_status: 'SUBMITTED',
      eligibility_status: 'CLEARED',
      safety_reason: 'All provided safety checks passed.',
      rule_version: 'v1.0-concept',
      check_in_status: 'NOT_CHECKED_IN',
    },
    ...([2, 3, 4, 5] as const).map((idx) => ({
      slot_index: idx,
      name: `Participant ${idx}`,
      age: null,
      weight_kg: null,
      consent_given: false,
      passport_status: 'NOT_SUBMITTED' as const,
      eligibility_status: 'NOT_SUBMITTED' as const,
      safety_reason: 'Awaiting 20-second participant form.',
      rule_version: 'v1.0-concept',
      check_in_status: 'NOT_CHECKED_IN' as const,
    })),
  ],
  expires_at: null,
};

export default function GroupPassportView({ passportToken, onBackToHome }: GroupPassportViewProps) {
  const [passport, setPassport] = useState<GroupPassportPublic | null>(null);
  const [activeIdx, setActiveIdx] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFallback, setIsFallback] = useState(false);

  const [name, setName] = useState('');
  const [age, setAge] = useState('');
  const [weight, setWeight] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [medicalFlags, setMedicalFlags] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const syncFormFromSlot = (data: GroupPassportPublic, slotIdx: number) => {
    const p = data.participants.find((item) => item.slot_index === slotIdx);
    if (!p) return;
    setName(p.name || `Participant ${slotIdx}`);
    setAge(p.age != null ? String(p.age) : '');
    setWeight(p.weight_kg != null ? String(p.weight_kg) : '');
    setConsent(Boolean(p.consent_given));
    setMedicalFlags([]);
    setEmergencyContact('');
  };

  useEffect(() => {
    (async () => {
      try {
        const data = passportToken
          ? await api.getGroupPassport(passportToken)
          : await api.getDemoGroupPassport();
        setPassport(data);
        setIsFallback(false);
        const firstIncomplete = data.participants.find((p) => p.passport_status !== 'SUBMITTED')?.slot_index ?? 1;
        setActiveIdx(firstIncomplete);
        syncFormFromSlot(data, firstIncomplete);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load Group Passport.';
        if (!passportToken || passportToken.startsWith('gp_demo')) {
          setPassport(DEMO_FALLBACK_PASSPORT);
          setIsFallback(true);
          setActiveIdx(2);
          syncFormFromSlot(DEMO_FALLBACK_PASSPORT, 2);
        } else {
          setError(msg);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [passportToken]);

  const handleSelectSlot = (slotIdx: number) => {
    setActiveIdx(slotIdx);
    setStatusMsg(null);
    if (passport) syncFormFromSlot(passport, slotIdx);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passport) return;
    setSaving(true);
    setStatusMsg(null);
    const parsedAge = age.trim() ? Number(age) : null;
    const parsedWeight = weight.trim() ? Number(weight) : null;

    try {
      if (isFallback) {
        const hasFlag = medicalFlags.length > 0;
        const missing = parsedAge == null || parsedWeight == null || !consent;
        const elig = missing || hasFlag ? 'PENDING_REVIEW' : parsedWeight < 35 || parsedWeight > 120 ? 'RESTRICTED' : 'CLEARED';
        const updatedParticipants = passport.participants.map((p) =>
          p.slot_index === activeIdx
            ? {
                ...p,
                name: name.trim() || `Participant ${activeIdx}`,
                age: parsedAge,
                weight_kg: parsedWeight,
                consent_given: consent,
                passport_status: 'SUBMITTED' as const,
                eligibility_status: elig as 'PENDING_REVIEW' | 'RESTRICTED' | 'CLEARED',
                safety_reason:
                  elig === 'CLEARED'
                    ? 'All provided safety checks passed.'
                    : 'Flagged for pre-river safety review.',
              }
            : p
        );
        const nextPassport = {
          ...passport,
          submitted_count: updatedParticipants.filter((p) => p.passport_status === 'SUBMITTED').length,
          cleared_count: updatedParticipants.filter((p) => p.eligibility_status === 'CLEARED').length,
          pending_review_count: updatedParticipants.filter((p) => p.eligibility_status === 'PENDING_REVIEW').length,
          restricted_count: updatedParticipants.filter((p) => p.eligibility_status === 'RESTRICTED').length,
          participants: updatedParticipants,
        };
        setPassport(nextPassport);
        setStatusMsg(`Saved Participant #${activeIdx} → ${elig}`);
      } else {
        const updated = await api.submitPassportParticipant(passport.passport_token, activeIdx, {
          name: name.trim() || `Participant ${activeIdx}`,
          age: parsedAge,
          weight_kg: parsedWeight,
          medical_flags: medicalFlags,
          emergency_contact: emergencyContact.trim(),
          consent_given: consent,
        });
        setPassport(updated);
        const saved = updated.participants.find((p) => p.slot_index === activeIdx);
        setStatusMsg(`Saved Participant #${activeIdx} → ${saved?.eligibility_status || 'SUBMITTED'}`);
        if (activeIdx < updated.group_size) {
          const nextIdx = activeIdx + 1;
          setActiveIdx(nextIdx);
          syncFormFromSlot(updated, nextIdx);
        }
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section className="sec paper" style={{ paddingTop: '110px', minHeight: '70vh' }}>
        <div className="wrap" style={{ maxWidth: 620 }}>
          <div className="card" style={{ padding: 28 }}>Loading 20-Second Group Safety Passport…</div>
        </div>
      </section>
    );
  }

  if (error || !passport) {
    return (
      <section className="sec paper" style={{ paddingTop: '110px', minHeight: '70vh' }}>
        <div className="wrap" style={{ maxWidth: 620 }}>
          <div className="card" style={{ padding: 28 }}>
            <span className="eyebrow">Group Safety Passport</span>
            <h2 style={{ marginTop: 8 }}>Link unavailable</h2>
            <p className="mt-2">{error || 'Group Passport not found.'}</p>
            <button type="button" className="btn ink sm mt-4" onClick={onBackToHome}>
              ← Back to OkGhumo
            </button>
          </div>
        </div>
      </section>
    );
  }

  const pct = Math.round((passport.submitted_count / Math.max(passport.group_size, 1)) * 100);
  const currentPart = passport.participants.find((p) => p.slot_index === activeIdx);

  return (
    <section className="sec paper" style={{ paddingTop: '104px', paddingBottom: '72px' }} data-testid="group-passport-view">
      <div className="wrap" style={{ maxWidth: 660 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn ghost sm" onClick={onBackToHome}>
            ← Back to Adventures
          </button>
          <span className="pill ok">
            {passport.submitted_count}/{passport.group_size} Completed ({pct}%)
          </span>
        </div>

        <div className="card" style={{ padding: '22px 20px' }}>
          <span className="eyebrow">20-Second Pre-River Safety Form</span>
          <h2 style={{ fontSize: 'clamp(22px, 4vw, 28px)', marginTop: 4 }}>{passport.activity_name}</h2>
          <p className="text-sm muted mt-1">
            Booking <strong>{passport.booking_id}</strong> · {passport.batch_label} · {passport.group_size} Participants
          </p>

          {/* Progress Bar */}
          <div style={{ height: 8, background: 'var(--line)', borderRadius: 999, overflow: 'hidden', marginTop: 14 }}>
            <div style={{ width: `${pct}%`, height: '100%', background: 'var(--sun)', transition: 'width 0.3s ease' }} />
          </div>

          {/* Participant Step Pills */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            {passport.participants.map((p) => (
              <button
                key={p.slot_index}
                type="button"
                className={`chip${activeIdx === p.slot_index ? ' on' : ''}`}
                onClick={() => handleSelectSlot(p.slot_index)}
              >
                #{p.slot_index} {p.eligibility_status === 'CLEARED' ? '✓' : p.eligibility_status === 'RESTRICTED' ? '⚠' : p.eligibility_status === 'PENDING_REVIEW' ? '⏳' : ''}
              </button>
            ))}
          </div>

          {currentPart && currentPart.passport_status === 'SUBMITTED' && (
            <div
              className="mt-4"
              style={{
                padding: '10px 14px',
                borderRadius: 10,
                background: currentPart.eligibility_status === 'CLEARED' ? '#f0fdf4' : '#fef2f2',
                border: `1px solid ${currentPart.eligibility_status === 'CLEARED' ? '#86efac' : '#fca5a5'}`,
                fontSize: 13.5,
              }}
            >
              <strong>Status: {currentPart.eligibility_status}</strong> — {currentPart.safety_reason}
            </div>
          )}

          {statusMsg && (
            <div
              role="status"
              className="mt-3"
              style={{ padding: '10px 14px', borderRadius: 10, background: '#ecfdf5', color: '#065f46', fontSize: 13.5 }}
            >
              {statusMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3 mt-4">
            <label className="field">
              <span>Participant #{activeIdx} Name</span>
              <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label className="field">
                <span>Age (yrs)</span>
                <input type="number" min={1} max={105} value={age} onChange={(e) => setAge(e.target.value)} placeholder="e.g. 26" />
              </label>
              <label className="field">
                <span>Weight (kg)</span>
                <input type="number" min={10} max={250} step="0.5" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="e.g. 64" />
              </label>
            </div>

            <label className="field">
              <span>Emergency Contact Phone</span>
              <input type="tel" value={emergencyContact} onChange={(e) => setEmergencyContact(e.target.value)} placeholder="+91 98..." />
            </label>

            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                Pre-River Safety Flags (Check any that apply)
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {MEDICAL_OPTIONS.map((opt) => {
                  const checked = medicalFlags.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`chip text-xs${checked ? ' on' : ''}`}
                      onClick={() =>
                        setMedicalFlags((prev) =>
                          checked ? prev.filter((x) => x !== opt.id) : [...prev, opt.id]
                        )
                      }
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                style={{ width: 18, height: 18, marginTop: 2 }}
              />
              <span>
                I confirm these participant details are accurate and consent to activity safety guidelines.
              </span>
            </label>

            <p className="text-xs muted">{passport.privacy_notice}</p>

            <button type="submit" className="btn sun" style={{ width: '100%' }} disabled={saving}>
              {saving ? 'Checking Safety & Saving…' : `Save Participant #${activeIdx} & Continue →`}
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
