import { useState, type SVGProps } from 'react';
import { ArrowUpRight, CheckCircle2, Clock, Sparkles, X } from 'lucide-react';
import { buildWhatsAppUrl, formatWhatsAppDisplay } from '../utils/whatsapp';

export function WhatsAppIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      {...props}
    >
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm5.77 14.07c-.24.68-1.4 1.3-1.95 1.38-.5.08-1.14.11-1.84-.11-.42-.14-.97-.32-1.67-.62-2.94-1.27-4.86-4.23-5.01-4.43-.15-.2-1.2-1.59-1.2-3.04 0-1.45.76-2.16 1.03-2.46.27-.3.59-.37.79-.37.2 0 .4.01.57.01.18 0 .43-.07.67.51.24.59.83 2.03.9 2.18.07.15.12.32.02.52-.1.2-.15.32-.3.5-.15.17-.31.39-.44.52-.15.15-.3.31-.13.61.17.3.76 1.25 1.63 2.02 1.12 1 2.06 1.31 2.36 1.46.3.15.47.12.64-.07.17-.2.74-.86.94-1.16.2-.3.4-.25.67-.15.27.1 1.73.82 2.03.97.3.15.5.22.57.35.07.12.07.71-.17 1.39Z" />
    </svg>
  );
}

export interface WhatsAppFloatProps {
  businessNumber?: string | null;
  openSeatsCount: number;
  onSimulateInPage?: (prompt: string) => void;
}

export const WA_QUICK_ACTIONS = [
  {
    label: 'Hold Saturday Rafting Seats',
    prompt: 'Hi OkGhumo! Please hold 4 seats for Saturday 10:30 AM 16km Shivpuri rafting.',
  },
  {
    label: '83m Bungee Weight & Slot Check',
    prompt: 'Hi OkGhumo! Can I check Saturday 11:30 AM 83m Jumpin Heights bungee eligibility and slots?',
  },
  {
    label: 'Resize Group (6 → 9 Seats)',
    prompt: 'Hi OkGhumo! Our group grew, can we resize our rafting hold from 6 to 9 seats?',
  },
  {
    label: 'Tapovan Reporting Pin & Gear FAQ',
    prompt: 'Hi OkGhumo! Please share the Tapovan reporting location pin and dry-bag details.',
  },
];

export default function WhatsAppFloat({
  businessNumber,
  openSeatsCount,
  onSimulateInPage,
}: WhatsAppFloatProps) {
  const [open, setOpen] = useState(false);
  const displayPhone = formatWhatsAppDisplay(businessNumber);

  return (
    <div className="wa-dock" data-testid="whatsapp-dock">
      {open && (
        <div
          className="wa-card"
          role="dialog"
          aria-label="OkGhumo WhatsApp Base Camp Desk"
          data-testid="whatsapp-drawer"
        >
          <div className="wa-card-head">
            <div className="flex items-center gap-2.5">
              <span className="wa-avatar">
                <WhatsAppIcon className="w-5 h-5" />
              </span>
              <div>
                <div className="font-semibold text-sm leading-tight">
                  OkGhumo Base Camp
                </div>
                <div className="text-[11px] opacity-80 flex items-center gap-1.5 mt-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#6ee7b7] inline-block" />
                  24×7 Hinglish &amp; English AI · {displayPhone}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="wa-close"
              aria-label="Close WhatsApp quick desk"
              onClick={() => setOpen(false)}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="wa-card-body">
            <div className="wa-bubble">
              Namaste! Tapovan river desk is online ({openSeatsCount} weekend seats open). Lock a
              15-minute provisional hold or ask safety questions directly on WhatsApp, with zero spam calls.
            </div>

            <div className="space-y-1.5 mt-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.12em] muted">
                Start Pre-Filled WhatsApp Chat
              </div>
              {WA_QUICK_ACTIONS.map((item) => (
                <a
                  key={item.label}
                  href={buildWhatsAppUrl(item.prompt, businessNumber)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="wa-action"
                >
                  <span>{item.label}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                </a>
              ))}
            </div>

            <div className="wa-meta-row">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3" /> 15-min holds
              </span>
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> DNC-safe alerts
              </span>
            </div>

            <div className="flex gap-2 mt-3">
              <a
                href={buildWhatsAppUrl(
                  'Hi OkGhumo! I would like to check Saturday rafting & bungee availability in Rishikesh.',
                  businessNumber
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="btn wa sm flex-1"
                data-testid="whatsapp-open-direct"
              >
                <WhatsAppIcon className="w-4 h-4" />
                Open WhatsApp
              </a>
              {onSimulateInPage && (
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => {
                    setOpen(false);
                    onSimulateInPage('Hold 4 seats for Saturday 10:30 AM rafting');
                  }}
                  title="Test the live WhatsApp AI webhook right on this page"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Try Bot
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        className="wa-fab"
        data-testid="whatsapp-fab"
        aria-expanded={open}
        aria-label="Chat with OkGhumo on WhatsApp"
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="wa-fab-icon">
          <WhatsAppIcon className="w-5 h-5" />
        </span>
        <span className="wa-fab-label">WhatsApp Desk</span>
        <span className="wa-fab-dot" aria-hidden="true" />
      </button>
    </div>
  );
}
