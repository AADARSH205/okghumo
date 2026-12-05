import { useState } from 'react';
import { Calculator } from 'lucide-react';

interface Props {
  demoEnquiriesCount: number;
}

export default function ImpactCalculator({ demoEnquiriesCount }: Props) {
  const [enquiryVolume, setEnquiryVolume] = useState<number>(Math.max(demoEnquiriesCount, 40));
  const [timePeriod, setTimePeriod] = useState<'Saturday' | 'Weekly' | 'Monthly'>('Saturday');
  const [missedEnquiries, setMissedEnquiries] = useState<number>(12);
  const [recoveryRatePct, setRecoveryRatePct] = useState<number>(50);
  const [avgBookingValue, setAvgBookingValue] = useState<number>(3000);
  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');

  const safeMissed = Math.max(0, Math.min(missedEnquiries, enquiryVolume));
  const safeRate = Math.max(0, Math.min(100, recoveryRatePct)) / 100;
  const safeValue = Math.max(0, avgBookingValue);

  const estimatedRecoveredBookings = Number((safeMissed * safeRate).toFixed(1));
  const illustrativeValue = Math.round(estimatedRecoveredBookings * safeValue);

  return (
    <div className="panel space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-[24px] leading-tight font-semibold flex items-center gap-2">
            <Calculator className="w-5 h-5 text-[var(--sun)]" aria-hidden="true" />
            Illustrative Impact Calculator
          </h3>
          <p className="text-sm muted mt-1.5">
            Demo-derived enquiry count:{' '}
            <strong className="text-[var(--ink)]">{demoEnquiriesCount}</strong> (manual assumptions below are editable).
          </p>
        </div>
        <span className="pill low">Illustrative, not revenue.</span>
      </div>

      <div className="grid g3">
        <label className="field">
          <span>Enquiry Volume (count)</span>
          <input
            type="number"
            min={0}
            value={enquiryVolume}
            onChange={(e) => setEnquiryVolume(Math.max(0, Number(e.target.value)))}
          />
        </label>

        <label className="field">
          <span>Time Period</span>
          <select
            value={timePeriod}
            onChange={(e) => setTimePeriod(e.target.value as 'Saturday' | 'Weekly' | 'Monthly')}
          >
            <option value="Saturday">Per Saturday</option>
            <option value="Weekly">Per Week</option>
            <option value="Monthly">Per Month</option>
          </select>
        </label>

        <label className="field">
          <span>Missed Enquiries (manual)</span>
          <input
            type="number"
            min={0}
            value={missedEnquiries}
            onChange={(e) => setMissedEnquiries(Math.max(0, Number(e.target.value)))}
          />
        </label>

        <label className="field">
          <span>Recovery Rate (%)</span>
          <input
            type="number"
            min={0}
            max={100}
            value={recoveryRatePct}
            onChange={(e) => setRecoveryRatePct(Math.max(0, Math.min(100, Number(e.target.value))))}
          />
        </label>

        <label className="field">
          <span>Avg Booking Value ({currency})</span>
          <input
            type="number"
            min={0}
            value={avgBookingValue}
            onChange={(e) => setAvgBookingValue(Math.max(0, Number(e.target.value)))}
          />
        </label>

        <label className="field">
          <span>Currency</span>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value as 'INR' | 'USD')}
          >
            <option value="INR">INR</option>
            <option value="USD">USD</option>
          </select>
        </label>
      </div>

      <div className="grid g2">
        <div className="note space-y-2">
          <div className="sum-row">
            <span className="muted text-xs uppercase tracking-[0.08em] font-semibold">
              Estimated Recovered Bookings ({timePeriod})
            </span>
          </div>
          <div
            className="text-[32px] leading-tight font-bold"
            style={{ letterSpacing: '-0.04em', color: 'var(--ink)' }}
          >
            {estimatedRecoveredBookings} bookings
          </div>
          <p className="text-xs muted">
            Formula: {safeMissed} Missed Enquiries × {recoveryRatePct}% Recovery Rate
          </p>
        </div>

        <div className="note space-y-2">
          <div className="sum-row">
            <span className="muted text-xs uppercase tracking-[0.08em] font-semibold">
              Illustrative Value ({timePeriod})
            </span>
          </div>
          <div
            className="text-[32px] leading-tight font-bold"
            style={{ letterSpacing: '-0.04em', color: 'var(--sun-ink)' }}
          >
            {currency} {illustrativeValue.toLocaleString()}
          </div>
          <p className="text-xs muted">
            Formula: {estimatedRecoveredBookings} × {currency} {safeValue.toLocaleString()} Avg Booking Value
          </p>
        </div>
      </div>

      <p className="text-xs muted font-medium">
        Disclaimer: Illustrative, not revenue. Output reflects manual assumptions and not realized bookings or guaranteed financial impact.
      </p>
    </div>
  );
}
