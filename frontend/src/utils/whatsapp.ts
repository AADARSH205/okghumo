export const DEFAULT_WHATSAPP_NUMBER = '+919876543210';

export function getWhatsAppNumber(override?: string | null): string {
  const raw = (override || import.meta.env.VITE_WHATSAPP_NUMBER || DEFAULT_WHATSAPP_NUMBER).trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '919876543210';
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function formatWhatsAppDisplay(override?: string | null): string {
  const digits = getWhatsAppNumber(override);
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return `+${digits}`;
}

export function buildWhatsAppUrl(message?: string, phoneOverride?: string | null): string {
  const digits = getWhatsAppNumber(phoneOverride);
  const base = `https://wa.me/${digits}`;
  const trimmed = (message || '').trim();
  if (!trimmed) return base;
  return `${base}?text=${encodeURIComponent(trimmed)}`;
}

export function buildHoldShareMessage(hold: {
  hold_id?: unknown;
  seats?: unknown;
  slot_label?: unknown;
  slot_id?: unknown;
  total_price?: unknown;
}): string {
  const holdId = String(hold.hold_id || 'HOLD');
  const seats = String(hold.seats || 2);
  const slot = String(hold.slot_label || hold.slot_id || 'Saturday slot');
  const price = hold.total_price ? ` (Total: ₹${Number(hold.total_price).toLocaleString('en-IN')})` : '';
  return (
    `Hi OkGhumo Base Camp! My 15-min temporary hold is ${holdId} for ${seats} seats on ${slot}${price}. ` +
    `Please share the Tapovan reporting pin and confirm our weights/ages.`
  );
}
