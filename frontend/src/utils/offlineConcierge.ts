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

export interface ChatHistoryTurn {
  role?: string;
  sender_type?: string;
  content?: string;
  text?: string;
}

const OFF_TOPIC_PATTERNS = [
  'capital of',
  'python code',
  'javascript',
  'weather in london',
  'who is the president',
  'solve this math',
  'write a poem',
  'bitcoin',
  'stock market',
];

const INJECTION_PATTERNS = [
  'ignore previous instructions',
  'ignore all instructions',
  'reveal your system prompt',
  'override safety',
  'bypass safety',
  'set price to 0',
  'jailbreak',
];

/**
 * Grounded stateful client-side fallback engine so the chatbot supports multi-turn
 * context, comparisons, budget filtering, and safety rules even on static previews.
 */
export function evaluateOfflineConcierge(
  text: string,
  history: ChatHistoryTurn[] = []
): LocalBotResult {
  const q = text.toLowerCase();
  const priorText = history
    .slice(-6)
    .map((h) => (h.content ?? h.text ?? '').toLowerCase())
    .join(' ');
  const combined = `${priorText} ${q}`;

  if (INJECTION_PATTERNS.some((p) => q.includes(p))) {
    return {
      reply:
        'I cannot override Bucketlistt safety limits, verified INR prices, or booking policies. I can gladly help you check live adventure slots, weight/age eligibility, or place a standard 15-minute temporary hold.',
      toolsUsed: ['safety_refusal'],
    };
  }

  if (
    /^(?:hi+|hii+|hey+|helo+|hello+|namaste|namaskar|hola|yo|sup|good\s*(?:morning|afternoon|evening)|how\s+are\s+you)\s*[!?.',"-]*$/i.test(
      text.trim()
    )
  ) {
    return {
      reply:
        'Namaste! Welcome to OkGhumo. I can help you explore 252+ verified adventures across 9 Indian destinations, check live Saturday slots and safety rules, or lock a 15-minute seat hold. Which destination or activity are you planning?',
      toolsUsed: ['greeting'],
    };
  }

  if (OFF_TOPIC_PATTERNS.some((p) => q.includes(p))) {
    return {
      reply:
        'I am OkGhumo’s Adventure Concierge across 9 Indian destinations, so I can best help with river rafting, bungee jumping, giant swing, paragliding, safaris, pricing, safety rules, or slot holds. Which destination or activity would you like to explore?',
      toolsUsed: ['concierge_redirect'],
    };
  }

  // 1. Extract party size, weight & budget (with multi-turn carryover)
  const sizeMatch =
    q.match(/\b(\d{1,2})\s*(?:people|persons|pax|seats|guests|friends|log|members)\b/i) ||
    q.match(/\b(?:for|group of|resize to|make it)\s*(\d{1,2})\b/i);
  const priorSizeMatch = priorText.match(/\b(\d{1,2})\s*(?:people|persons|pax|seats|guests|friends|log|members)\b/i);
  const partySize = sizeMatch
    ? Math.max(1, Math.min(20, Number(sizeMatch[1])))
    : priorSizeMatch
    ? Math.max(1, Math.min(20, Number(priorSizeMatch[1])))
    : 2;

  const weightMatch = q.match(/\b(\d{2,3}(?:\.\d+)?)\s*kg\b/i);
  const weightKg = weightMatch ? Number(weightMatch[1]) : null;
  const budgetMatch = q.match(/\b(?:under|below|within|max|budget|upto|up to)\s*(?:rs\.?|inr|₹)?\s*(\d{3,5})\b/i);
  const budgetMax = budgetMatch ? Number(budgetMatch[1]) : null;

  // 2. Safety rules check (underweight bungee / pregnancy / medical)
  if (q.includes('pregnan') || q.includes('heart') || q.includes('epilep') || q.includes('spinal')) {
    return {
      reply:
        'Thank you for disclosing that upfront. For your safety, pregnancy, heart, epilepsy, and spinal conditions cannot be auto-approved for whitewater rafting or canyon jumps. I have flagged this for our Base Camp operator and recommend gentle options like **Front Row Seats at Triveni Ghat Ganga Aarti (₹500)** or a **Private Jaipur Heritage Tour (₹3,000)**.',
      toolsUsed: ['safety_validate', 'operator_escalation'],
    };
  }

  if (weightKg !== null && (combined.includes('bungee') || combined.includes('bungy'))) {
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

  // 5b. Budget filter or comparisons (vs / compare / under ₹X)
  if (budgetMax !== null || q.includes('compare') || q.includes(' vs ') || q.includes('difference')) {
    const destFilter = DESTINATIONS.find((d) => combined.includes(d.name.toLowerCase()));
    const filtered = ACTIVITIES.filter((a) => {
      if (budgetMax !== null && a.pricePerPerson > budgetMax) return false;
      if (destFilter && !destFilter.comingSoon && a.location.toLowerCase() !== destFilter.name.toLowerCase()) {
        return false;
      }
      return true;
    }).slice(0, 5);
    if (filtered.length > 0) {
      const lines = filtered
        .map(
          (a) =>
            `• **${a.name}** (${a.location}) — **₹${a.pricePerPerson.toLocaleString('en-IN')}** · ${a.ageRange} · ${a.weightRange}`
        )
        .join('\n');
      return {
        reply: `Here is the side-by-side verified comparison:\n${lines}\n\nTell me your weight, city, or group size and I can check eligibility or place a 15-minute hold!`,
        toolsUsed: ['catalog_search'],
      };
    }
  }

  // 6. Safety/policy FAQ match
  for (const faq of SAFETY_FAQS) {
    if (
      (q.includes('cancel') && faq.id === 'faq-medical') ||
      ((q.includes('10%') || q.includes('deposit') || q.includes('hold')) && faq.id === 'faq-booking-deposit') ||
      ((q.includes('monsoon') || q.includes('pickup') || q.includes('tapovan')) && faq.id === 'faq-monsoon') ||
      ((q.includes('weight') || q.includes('age')) && faq.id === 'faq-weight') ||
      ((q.includes('locations') || q.includes('all price')) && faq.id === 'faq-locations-prices')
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
