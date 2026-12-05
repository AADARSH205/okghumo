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
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Calculator className="w-4 h-4 text-emerald-600" />
            Illustrative Impact Calculator
          </h3>
          <p className="text-xs text-slate-500">
            Demo-derived enquiry count: <span className="font-semibold text-slate-700">{demoEnquiriesCount}</span> (manual assumptions below are editable).
          </p>
        </div>
        <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
          Illustrative, not revenue.
        </span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-600">Enquiry Volume (count)</span>
          <input
            type="number"
            min={0}
            value={enquiryVolume}
            onChange={(e) => setEnquiryVolume(Math.max(0, Number(e.target.value)))}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-600">Time Period</span>
          <select
            value={timePeriod}
            onChange={(e) => setTimePeriod(e.target.value as 'Saturday' | 'Weekly' | 'Monthly')}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 bg-white"
          >
            <option value="Saturday">Per Saturday</option>
            <option value="Weekly">Per Week</option>
            <option value="Monthly">Per Month</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-600">Missed Enquiries (manual)</span>
          <input
            type="number"
            min={0}
            value={missedEnquiries}
            onChange={(e) => setMissedEnquiries(Math.max(0, Number(e.target.value)))}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-600">Recovery Rate (%)</span>
          <input
            type="number"
            min={0}
            max={100}
            value={recoveryRatePct}
            onChange={(e) => setRecoveryRatePct(Math.max(0, Math.min(100, Number(e.target.value))))}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-600">Avg Booking Value ({currency})</span>
          <input
            type="number"
            min={0}
            value={avgBookingValue}
            onChange={(e) => setAvgBookingValue(Math.max(0, Number(e.target.value)))}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
          />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-600">Currency</span>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value as 'INR' | 'USD')}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 bg-white"
          >
            <option value="INR">INR</option>
            <option value="USD">USD</option>
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-lg border border-slate-200">
        <div>
          <div className="text-xs text-slate-500">Estimated Recovered Bookings ({timePeriod})</div>
          <div className="text-2xl font-bold text-slate-900">{estimatedRecoveredBookings} bookings</div>
          <div className="text-[11px] text-slate-500 mt-1">
            Formula: {safeMissed} Missed Enquiries × {recoveryRatePct}% Recovery Rate
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">Illustrative Value ({timePeriod})</div>
          <div className="text-2xl font-bold text-emerald-700">
            {currency} {illustrativeValue.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Formula: {estimatedRecoveredBookings} × {currency} {safeValue.toLocaleString()} Avg Booking Value
          </div>
        </div>
      </div>

      <p className="text-xs font-medium text-amber-800">
        Disclaimer: Illustrative, not revenue. Output reflects manual assumptions and not realized bookings or guaranteed financial impact.
      </p>
    </div>
  );
}
