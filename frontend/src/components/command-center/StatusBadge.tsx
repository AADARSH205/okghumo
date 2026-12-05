import { AlertTriangle, CheckCircle2, MinusCircle, XCircle } from 'lucide-react';

export type StatusTone = 'green' | 'yellow' | 'red' | 'grey';

interface StatusBadgeProps {
  tone: StatusTone;
  label: string;
  className?: string;
}

const TONE_STYLES: Record<StatusTone, { bg: string; text: string; border: string }> = {
  green: {
    bg: 'bg-[#e8f6ee]',
    text: 'text-[#14643a]',
    border: 'border-[#b7e2c8]',
  },
  yellow: {
    bg: 'bg-[#fef6dc]',
    text: 'text-[#8a5700]',
    border: 'border-[#f4d786]',
  },
  red: {
    bg: 'bg-[#fdeceb]',
    text: 'text-[#a61d14]',
    border: 'border-[#f5beba]',
  },
  grey: {
    bg: 'bg-[#f1f3f5]',
    text: 'text-[#495057]',
    border: 'border-[#d8dde3]',
  },
};

export default function StatusBadge({ tone, label, className = '' }: StatusBadgeProps) {
  const s = TONE_STYLES[tone];
  const Icon =
    tone === 'green'
      ? CheckCircle2
      : tone === 'yellow'
      ? AlertTriangle
      : tone === 'red'
      ? XCircle
      : MinusCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[15px] font-semibold leading-tight ${s.bg} ${s.text} ${s.border} ${className}`}
    >
      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
