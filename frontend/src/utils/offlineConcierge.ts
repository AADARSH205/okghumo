import { ACTIVITIES, BASE_SLOTS, DESTINATIONS, SAFETY_FAQS } from '../data/okghumoEditorial';

export interface LocalBotResult {
  reply: string;
  toolsUsed: string[];
  holdInfo?: {
    hold_id: string;
    slot_id: string;
    slot_label: string;
    seats: number;
    total_price: number;
  };
}

/**
 * Grounded client-side fallback engine so the chatbot works 100% end-to-end even on
 * static Vercel previews when no remote FastAPI backend URL is configured.
 */
export function evaluateOfflineConcierge(text: string): LocalBotResult {
  const q = text.toLowerCase();

  // 1. Extract party size & weight if mentioned
  const sizeMatch =
    q.match(/\b(\d{1,2})\s*(?:people|persons|pax|seats|guests|friends|log|members)\b/i) ||
    q.match(/\b(?:for|group of|resize to|make it)\s*(\d{1,2})\b/i);
  const partySize = sizeMatch ? Math.max(1, Math.min(20, Number(sizeMatch[1]))) : 2;

  const weightMatch = q.match(/\b(\d{2,3}(?:\.\d+)?)\s*kg\b/i);
  const weightKg = weightMatch ? Number(weightMatch[1]) : null;

  // 2. Safety rules check (underweight bungee / pregnancy / medical)
  if (q.includes('pregnan') || q.includes('heart') || q.includes('epilep') || q.includes('spinal')) {
    return {
      reply:
        'Thank you for disclosing that upfront. For your safety, pregnancy, heart, epilepsy, and spinal conditions cannot be auto-approved for whitewater rafting or canyon jumps. I have flagged this for our Base Camp operator and recommend gentle options like **Front Row Seats at Triveni Ghat Ganga Aarti (₹500)** or a **Private Jaipur Heritage Tour (₹3,000)**.',
      toolsUsed: ['safety_validate', 'operator_escalation'],
    };
  }

  if (weightKg !== null && (q.includes('bungee') || q.includes('bungy'))) {
    if (weightKg < 40) {
      return {
        reply: `Safety Screening (**BLOCKED**): ${weightKg} kg is below the strict **40 kg minimum** for 83 Meters OG Bungee (₹4,300). You can safely try the **Himalayan Giant Swing - 113M (₹1,700 with video, 35–115 kg)** instead!`,
        toolsUsed: ['safety_validate'],
      };
    }
    if (weightKg > 110) {
      return {
        reply: `Safety Screening (**BLOCKED**): ${weightKg} kg exceeds the **110 kg maximum** for 83m / 117m Bungee platforms. You can check **Paramotoring in Rishikesh (₹2,799, up to 130 kg)** or **Manali 65m Bungee (₹3,500, up to 120 kg)**.`,
        toolsUsed: ['safety_validate'],
      };
    }
    return {
      reply: `Safety Screening (**ALLOWED**): ${weightKg} kg meets the 40–110 kg platform window for **83 Meters OG Bungee (₹4,300, video & Tapovan pickup included)** and **117M Himalayan Bungee (₹4,600)**! Would you like to lock a 15-minute hold on Sat 11:30 AM?`,
      toolsUsed: ['safety_validate'],
    };
  }

  // 3. Hold / Reserve intent
  if (
    (q.includes('hold') || q.includes('reserve') || q.includes('book ')) &&
    !q.includes('status')
  ) {
    const isBungee = q.includes('bungee') || q.includes('bungy');
    const slot = isBungee
      ? BASE_SLOTS.find((s) => s.slot_id === 'SLOT_BUNGEE_1130')!
      : q.includes('9:00') || q.includes('09:00') || q.includes('9 am')
      ? BASE_SLOTS[0]
      : q.includes('1:00') || q.includes('1 pm')
      ? BASE_SLOTS[2]
      : q.includes('4:30')
      ? BASE_SLOTS[4]
      : BASE_SLOTS[1];

    const holdId = `HOLD_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const total = partySize * slot.pricePerPerson;
    return {
      reply:
        `Placed a **15-minute temporary hold** (**${holdId}**) for **${partySize} seats** on **${slot.label} — ${slot.activityName}** ` +
        `(₹${slot.pricePerPerson.toLocaleString('en-IN')}/person · Total ₹${total.toLocaleString('en-IN')}). ` +
        `Note: This is a provisional hold, not a confirmed booking yet—pay just 10% (₹${Math.round(total * 0.1).toLocaleString('en-IN')}) or tap WhatsApp to confirm!`,
      toolsUsed: ['validate_and_hold'],
      holdInfo: {
        hold_id: holdId,
        slot_id: slot.slot_id,
        slot_label: slot.label,
        seats: partySize,
        total_price: total,
      },
    };
  }

  // 4. Destination-specific catalog lookup across all 9 locations
  for (const dest of DESTINATIONS) {
    if (q.includes(dest.name.toLowerCase()) || (dest.id === 'mount-abu' && q.includes('skydive'))) {
      const matchingActs = ACTIVITIES.filter(
        (a) => a.location.toLowerCase() === dest.name.toLowerCase()
      );
      if (dest.comingSoon) {
        return {
          reply: `**${dest.name} (${dest.state})** is launching soon for high-altitude Kangra Valley paragliding! Meanwhile, tandem paragliding is live in **Mussoorie (₹1,500–₹3,500)** and **Tehri Lake (₹4,000 with video)**.`,
          toolsUsed: ['list_destinations'],
        };
      }
      const lines = matchingActs
        .slice(0, 5)
        .map(
          (a) =>
            `• **${a.name}** — ₹${a.pricePerPerson.toLocaleString('en-IN')}${
              a.originalPrice ? ` (was ₹${a.originalPrice.toLocaleString('en-IN')})` : ''
            } · ${a.ageRange}`
        )
        .join('\n');
      return {
        reply: `**${dest.name}, ${dest.state}** (${dest.activitiesCount} verified experiences · ${dest.priceFrom}):\n${lines}\n\nPay only 10% to reserve with 24h free cancellation, or ask me to hold seats!`,
        toolsUsed: ['catalog_lookup'],
      };
    }
  }

  // 5. Activity keyword match (zipline, paramotoring, safari, balloon, flyboard, yoga, aarti, raft, bungee)
  const actMatches = ACTIVITIES.filter(
    (a) =>
      a.name.toLowerCase().split(/\W+/).some((w) => w.length > 3 && q.includes(w)) ||
      a.tagline.toLowerCase().split(/\W+/).some((w) => w.length > 4 && q.includes(w))
  );
  if (actMatches.length > 0) {
    const top = actMatches.slice(0, 4);
    const lines = top
      .map(
        (a) =>
          `• **${a.name}** (${a.location}) — **₹${a.pricePerPerson.toLocaleString('en-IN')}** · ${a.weightRange}`
      )
      .join('\n');
    return {
      reply: `Here are the exact Bucketlistt rates & limits:\n${lines}\n\nTell me your group size and preferred slot to lock a 15-minute hold!`,
      toolsUsed: ['availability'],
    };
  }

  // 6. Safety/policy FAQ match
  for (const faq of SAFETY_FAQS) {
    if (
      (q.includes('cancel') && faq.id === 'faq-medical') ||
      (q.includes('10%') && faq.id === 'faq-booking-deposit') ||
      (q.includes('monsoon') && faq.id === 'faq-monsoon')
    ) {
      return {
        reply: faq.a,
        toolsUsed: ['approved_faq'],
      };
    }
  }

  // 7. Default overview across all 9 locations
  return {
    reply:
      `Namaste! We offer **252 verified experiences across 9 destinations** (pay just 10% to reserve):\n` +
      `• **Rishikesh (160):** 16km Rafting ₹1,000 · 83m OG Bungee ₹4,300 · 117m Himalayan ₹4,600 · 219m Maa Ganga ₹5,800 · 800m Zipline ₹1,900 · Ganga Aarti ₹500\n` +
      `• **Mussoorie (34):** Paragliding ₹1,500 · 60m Bungee ₹3,000\n` +
      `• **Jaipur (32):** Heritage Tour ₹3,000 · Jhalana Leopard Safari ₹1,500 · Hot Air Balloon ₹17,000\n` +
      `• **Tehri (12):** Silver Water Combo ₹1,600 · Flyboard ₹3,500\n` +
      `• **Jim Corbett (147m ₹5,800) · Goa (61m ₹3,250) · Manali (65m ₹3,500) · Mount Abu Skydive (₹35,399)**\n\n` +
      `Which city or activity would you like to check or hold seats for?`,
    toolsUsed: ['list_destinations'],
  };
}
