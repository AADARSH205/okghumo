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
    <div className="bg-[#FFFFFF] rounded-[14px] border border-[#E6E7EC] p-[24px] space-y-[26px] shadow-[0_2px_12px_rgba(11,11,18,0.04)]">
      <div className="flex flex-wrap items-center justify-between gap-[14px]">
        <div>
          <h3 className="text-[23px] leading-[28px] font-semibold text-[#0B0B12] flex items-center gap-[8px]">
            <Calculator className="w-5 h-5 text-[#FF7A26]" />
            Illustrative Impact Calculator
          </h3>
          <p className="text-[14px] leading-[20px] font-medium text-[#6B6F7C] mt-[6px]">
            Demo-derived enquiry count:{' '}
            <span className="font-semibold text-[#0B0B12]">{demoEnquiriesCount}</span> (manual assumptions below are editable).
          </p>
        </div>
        <span className="text-[12px] leading-[16px] font-semibold tracking-[0.08em] px-[14px] py-[6px] rounded-full bg-[#F5F5F7] text-[#FF7A26] border border-[#E6E7EC]">
          Illustrative, not revenue.
        </span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-[14px] text-[14px]">
        <label className="space-y-[6px]">
          <span className="text-[12px] leading-[16px] font-semibold text-[#6B6F7C]">Enquiry Volume (count)</span>
          <input
            type="number"
            min={0}
            value={enquiryVolume}
            onChange={(e) => setEnquiryVolume(Math.max(0, Number(e.target.value)))}
            className="w-full rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] px-[16px] py-[12px] text-[16px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
          />
        </label>
        <label className="space-y-[6px]">
          <span className="text-[12px] leading-[16px] font-semibold text-[#6B6F7C]">Time Period</span>
          <select
            value={timePeriod}
            onChange={(e) => setTimePeriod(e.target.value as 'Saturday' | 'Weekly' | 'Monthly')}
            className="w-full rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] px-[16px] py-[12px] text-[16px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
          >
            <option value="Saturday">Per Saturday</option>
            <option value="Weekly">Per Week</option>
            <option value="Monthly">Per Month</option>
          </select>
        </label>
        <label className="space-y-[6px]">
          <span className="text-[12px] leading-[16px] font-semibold text-[#6B6F7C]">Missed Enquiries (manual)</span>
          <input
            type="number"
            min={0}
            value={missedEnquiries}
            onChange={(e) => setMissedEnquiries(Math.max(0, Number(e.target.value)))}
            className="w-full rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] px-[16px] py-[12px] text-[16px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
          />
        </label>
        <label className="space-y-[6px]">
          <span className="text-[12px] leading-[16px] font-semibold text-[#6B6F7C]">Recovery Rate (%)</span>
          <input
            type="number"
            min={0}
            max={100}
            value={recoveryRatePct}
            onChange={(e) => setRecoveryRatePct(Math.max(0, Math.min(100, Number(e.target.value))))}
            className="w-full rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] px-[16px] py-[12px] text-[16px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
          />
        </label>
        <label className="space-y-[6px]">
          <span className="text-[12px] leading-[16px] font-semibold text-[#6B6F7C]">Avg Booking Value ({currency})</span>
          <input
            type="number"
            min={0}
            value={avgBookingValue}
            onChange={(e) => setAvgBookingValue(Math.max(0, Number(e.target.value)))}
            className="w-full rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] px-[16px] py-[12px] text-[16px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
          />
        </label>
        <label className="space-y-[6px]">
          <span className="text-[12px] leading-[16px] font-semibold text-[#6B6F7C]">Currency</span>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value as 'INR' | 'USD')}
            className="w-full rounded-[14px] border border-[#E6E7EC] bg-[#FFFFFF] text-[#0B0B12] px-[16px] py-[12px] text-[16px] focus:outline-none focus:ring-2 focus:ring-[#5C8CFF]"
          >
            <option value="INR">INR</option>
            <option value="USD">USD</option>
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-[14px] bg-[#F5F5F7] p-[24px] rounded-[14px] border border-[#E6E7EC]">
        <div>
          <div className="text-[12px] leading-[16px] font-semibold text-[#6B6F7C]">
            Estimated Recovered Bookings ({timePeriod})
          </div>
          <div className="text-[32px] leading-[38px] font-semibold text-[#0B0B12] mt-[6px]">
            {estimatedRecoveredBookings} bookings
          </div>
          <div className="text-[12px] leading-[16px] text-[#6B6F7C] mt-[6px]">
            Formula: {safeMissed} Missed Enquiries × {recoveryRatePct}% Recovery Rate
          </div>
        </div>
        <div>
          <div className="text-[12px] leading-[16px] font-semibold text-[#6B6F7C]">
            Illustrative Value ({timePeriod})
          </div>
          <div className="text-[32px] leading-[38px] font-semibold text-[#FF7A26] mt-[6px]">
            {currency} {illustrativeValue.toLocaleString()}
          </div>
          <div className="text-[12px] leading-[16px] text-[#6B6F7C] mt-[6px]">
            Formula: {estimatedRecoveredBookings} × {currency} {safeValue.toLocaleString()} Avg Booking Value
          </div>
        </div>
      </div>

      <p className="text-[12px] leading-[16px] font-medium text-[#6B6F7C]">
        Disclaimer: Illustrative, not revenue. Output reflects manual assumptions and not realized bookings or guaranteed financial impact.
      </p>
    </div>
  );
}
