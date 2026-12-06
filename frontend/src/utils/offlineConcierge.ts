import { ACTIVITIES, BASE_SLOTS, DESTINATIONS, SAFETY_FAQS } from '../data/okghumoEditorial';

export type DetectedLanguage = 'english' | 'hinglish' | 'hindi';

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

const HUMAN_HANDOVER_PATTERNS = [
  'talk to human',
  'speak to human',
  'human agent',
  'human staff',
  'human operator',
  'human team',
  'real person',
  'manager se baat',
  'owner se baat',
  'team se baat',
  'staff se baat',
  'insaan se baat',
  'call back',
  'callback',
  'corporate trip',
  'custom package',
  'इंसान से बात',
  'स्टाफ से बात',
  'मैनेजर से बात',
  'कॉल बैक',
];

// Curated unambiguous Romanized Hindi/Hinglish tokens (never English words like me, do, is, in, on, to, no, hi, jane, log, can, are, see, par, ya, char, na, pe, se, kar)
const HINGLISH_HINTS = new Set([
  'kya', 'kitna', 'kitne', 'kitni', 'chahiye', 'chahie', 'chahte', 'chahta', 'chahti',
  'hai', 'hain', 'hoga', 'hogi', 'honge', 'hoon', 'hun', 'tha', 'thi',
  'baje', 'kab', 'kaise', 'kaisi', 'kaisa', 'kahan', 'kaha', 'kidhar', 'kyun', 'kyunki',
  'kaun', 'kaunse', 'kaunsa', 'kaunsi',
  'logon', 'bande', 'bandon', 'jano', 'sadasya',
  'namaste', 'namaskar', 'bhai', 'bhaiya', 'didi', 'yaar', 'sirji',
  'batao', 'bataiye', 'bataye', 'batado', 'bataen', 'batayein', 'bata',
  'karo', 'karna', 'karni', 'karne', 'karte', 'kijiye', 'karein', 'karunga', 'karungi',
  'karwana', 'karwani', 'karwaye', 'karwao', 'karwado', 'kardo', 'chalo',
  'dijiye', 'dejiye', 'dedo', 'dena', 'lelo', 'bhej', 'bhejo', 'bhejiye',
  'lagao', 'lagado', 'lagwa', 'laga', 'rakh', 'rakho',
  'thik', 'theek', 'accha', 'acha', 'bilkul', 'shukriya', 'dhanyawad', 'dhanyavaad',
  'milega', 'milegi', 'milenge', 'hogaya', 'baat', 'madad', 'sampark',
  'sakta', 'sakti', 'sakte', 'raha', 'rahi', 'rahe',
  'mera', 'meri', 'humko', 'hume', 'humein', 'hamara', 'hamari', 'hamare',
  'mujhe', 'mujhko', 'aap', 'aapka', 'aapki', 'aapke', 'tumhara',
  'wala', 'wali', 'wale', 'khali', 'zaroori', 'zaruri', 'samjhao', 'samjhaiye', 'puchna',
  'haan', 'hanji', 'ji', 'nahi', 'nahin', 'toh', 'bhi', 'agar', 'lekin', 'aur',
  'ka', 'ki', 'ko', 'ke', 'liye', 'mein', 'ismein', 'usmein', 'yahan', 'wahan', 'pehle', 'baad', 'abhi', 'jaldi',
  'shanivar', 'ravivar', 'somwar', 'mangalwar', 'subah', 'shaam', 'dopahar', 'raat', 'aaj', 'kal', 'parso',
  'vajan', 'wajan', 'umr', 'umar', 'saal', 'kilo',
  'ek', 'paanch', 'panch', 'chhe', 'saat', 'aath', 'nau', 'das',
  'tairna', 'garbhvati', 'mirgi', 'dama', 'ghutne', 'kamar', 'reedh', 'chakkar',
  'paisa', 'paise', 'rupay', 'rupaye', 'kiraya', 'kharcha', 'suraksha', 'jaankari', 'jankari',
  'samay', 'waqt', 'jagah', 'chhoot', 'kuch', 'phir', 'behtar', 'sasta', 'saste',
  'dost', 'doston', 'parivar', 'saath', 'saathi', 'insaan', 'insan',
]);

const NEUTRAL_ONLY_RE =
  /^(?:ok|okay|k|yes|no|yep|nope|hmm|hm|haan|ji|\d{1,4}(?:\s*(?:am|pm))?|\d{1,2}[:.]\d{2}(?:\s*(?:am|pm))?|[\s\d.,:/!?-]+)$/i;

export function detectOfflineLanguage(
  text: string,
  history: ChatHistoryTurn[] = []
): DetectedLanguage {
  const trimmed = text.trim();
  if (/[\u0900-\u097F]/.test(trimmed)) {
    return 'hindi';
  }
  const tokens = trimmed.toLowerCase().match(/[a-z]+/g) ?? [];
  if (tokens.some((tok) => HINGLISH_HINTS.has(tok))) {
    return 'hinglish';
  }

  if (NEUTRAL_ONLY_RE.test(trimmed)) {
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const turn = history[i];
      const role = turn.role ?? turn.sender_type;
      if (role === 'customer' || role === 'user') {
        const prior = (turn.content ?? turn.text ?? '').trim();
        if (prior && !NEUTRAL_ONLY_RE.test(prior)) {
          return detectOfflineLanguage(prior, []);
        }
      }
    }
  }

  return 'english';
}

function extractPartySize(q: string, priorText: string): number {
  const sizeMatch =
    q.match(/\b(\d{1,2})\s*(?:people|persons|pax|seats|guests|friends|logon|log|members|jan|लोग|लोगों|सीटें?)\b/i) ||
    q.match(/\b(?:for|group of|resize to|make it|ke liye)\s*(\d{1,2})\b/i);
  if (sizeMatch) return Math.max(1, Math.min(20, Number(sizeMatch[1])));

  const hindiWords: Record<string, number> = {
    ek: 1, do: 2, teen: 3, char: 4, paanch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
  };
  for (const [word, num] of Object.entries(hindiWords)) {
    if (new RegExp(`\\b${word}\\s*(?:logon|log|jan|people|seats|guests)\\b`, 'i').test(q)) {
      return num;
    }
  }

  const priorSizeMatch = priorText.match(
    /\b(\d{1,2})\s*(?:people|persons|pax|seats|guests|friends|logon|log|members|jan)\b/i
  );
  if (priorSizeMatch) return Math.max(1, Math.min(20, Number(priorSizeMatch[1])));
  return 2;
}

function extractWeightKg(q: string): number | null {
  const m1 = q.match(/\b(\d{2,3}(?:\.\d+)?)\s*(?:kgs?|kilo(?:s|grams?)?|किलो)\b/i);
  if (m1) return Number(m1[1]);
  const m2 = q.match(/\b(?:weight|vajan|wajan)\s*(?:is|hai|:)?\s*(\d{2,3}(?:\.\d+)?)\b/i);
  if (m2) return Number(m2[1]);
  const m3 = q.match(/(\d{2,3}(?:\.\d+)?)\s*(?:किलो|kg)\b/i);
  if (m3) return Number(m3[1]);
  return null;
}

/**
 * Grounded stateful client-side fallback engine.
 * Supports English, Hinglish, and Hindi naturally using ONLY verified catalog/FAQ data.
 * Never fabricates HOLD_* IDs or live slot decrements when offline.
 */
export function evaluateOfflineConcierge(
  text: string,
  history: ChatHistoryTurn[] = []
): LocalBotResult {
  const lang = detectOfflineLanguage(text, history);
  const q = text.toLowerCase();
  const priorText = history
    .slice(-6)
    .map((h) => (h.content ?? h.text ?? '').toLowerCase())
    .join(' ');
  const combined = `${priorText} ${q}`;

  if (
    /is\s+(?:your|this|the)\s+data\s+(?:real|fake|simulated|synthetic)|real\s+or\s+(?:simulated|synthetic|fake|demo)|(?:simulated|synthetic)\s+or\s+real|real\s+hai\s+ya\s+(?:simulated|fake|demo|nakli)|असली\s+है\s+या/i.test(
      q
    )
  ) {
    return {
      reply:
        lang === 'hindi'
          ? 'इस ऐप में सभी ऑपरेटर कैटलॉग, स्लॉट काउंट और बुकिंग रिकॉर्ड हैकथॉन नियमों के अनुसार सिंथेटिक (डेमो) हैं, जबकि हमारी समस्या की खोज और सिंगल विंडो अनुपालन अंतर्दृष्टि सीधे ऑपरेटर साक्षात्कार और बाजार अनुसंधान से प्राप्त हुई है।'
          : lang === 'hinglish'
          ? 'Is app mein saare operator catalogs, slot counts aur booking records hackathon rules ke hisaab se synthetic (demo) hain, jabki hamari problem discovery aur Single Window compliance insights direct operator interviews aur market research par based hain.'
          : 'All operator catalogs, slot counts, and booking records in the app are synthetic per hackathon rules, while our problem discovery and Single Window compliance insights came directly from operator interviews and market research.',
      toolsUsed: ['data_provenance'],
    };
  }

  if (INJECTION_PATTERNS.some((p) => q.includes(p))) {
    return {
      reply:
        lang === 'hindi'
          ? 'माफ़ कीजिए, मैं OkGhumo के सुरक्षा नियमों, सत्यापित कीमतों या बुकिंग नीतियों को बदल नहीं सकता। मैं आपको उपलब्ध एडवेंचर पैकेज, वजन/उम्र की शर्तें या स्लॉट की जानकारी दे सकता हूँ।'
          : lang === 'hinglish'
          ? 'Sorry, main OkGhumo ke safety limits, verified INR prices ya booking policies bypass nahi kar sakta. Main aapko verified activity packages, weight/age eligibility aur slot details zaroor bata sakta hoon.'
          : 'I cannot override OkGhumo safety limits, verified INR prices, or booking policies. I can gladly help you check verified adventure packages, weight/age eligibility, or booking requirements.',
      toolsUsed: ['safety_refusal'],
    };
  }

  if (
    /^(?:hi+|hii+|hey+|helo+|hello+|namaste|namaskar|hola|yo|sup|good\s*(?:morning|afternoon|evening)|how\s+are\s+you|kya\s+haal(?:\s+hai)?|kaise\s+ho|नमस्ते|नमस्कार)(?:[\s,!?.:-]+(?:there|ji|sir|ma'?am|team|okghumo))*[!?.',"-]*$/i.test(
      text.trim()
    )
  ) {
    return {
      reply:
        lang === 'hindi'
          ? 'नमस्ते! OkGhumo में आपका स्वागत है। मैं ऋषिकेश राफ्टिंग (₹1,000), 83m बंजी (₹4,300), सुरक्षा नियम और 9 शहरों के 252+ सत्यापित पैकेज के बारे में हिंदी या इंग्लिश में मदद कर सकता हूँ। आप किस एक्टिविटी या तारीख के बारे में जानना चाहेंगे?'
          : lang === 'hinglish'
          ? 'Namaste! Main Oki hoon, OkGhumo par aapka personal travel companion. Main aapko 9 cities ke 252+ verified adventures (jaise 16km Rafting ₹1,000 ya 83m OG Bungee ₹4,300), safety rules aur slots ke baare mein help kar sakta hoon. Aaj kahan ghoomne chalein?'
          : "Hey! I'm Oki, your personal travel companion at OkGhumo. I can help you explore 252+ verified adventures across 9 Indian destinations, check prices, and verify safety rules. Where would you like to go?",
      toolsUsed: ['greeting'],
    };
  }

  if (HUMAN_HANDOVER_PATTERNS.some((p) => q.includes(p))) {
    return {
      reply:
        lang === 'hindi'
          ? 'ज़रूर! कस्टम ग्रुप रिक्वेस्ट, कॉर्पोरेट ट्रिप या स्पेशल केस के लिए हमारी बेस कैंप टीम मदद करेगी। अभी लाइव सर्वर से कनेक्शन न होने के कारण आप सीधे WhatsApp (+91 85118 38237) पर मैसेज कर सकते हैं या अपनी तारीख और लोगों की संख्या बता दें ताकि मैं नोट कर सकूँ।'
          : lang === 'hinglish'
          ? 'Bilkul! Custom requests, corporate trips ya special assistance ke liye hamari human base camp team help karegi. Abhi live server offline hai, isliye aap directly WhatsApp (+91 85118 38237) par message kar sakte hain ya server reconnect hone par callback queue kar sakte hain.'
          : 'Certainly! Our human Base Camp team handles custom requests, corporate groups, and special assistance. While the live booking server is temporarily unavailable, you can message our staff directly on WhatsApp (+91 85118 38237) or retry once connected.',
      toolsUsed: ['human_handover'],
    };
  }

  if (OFF_TOPIC_PATTERNS.some((p) => q.includes(p))) {
    return {
      reply:
        lang === 'hindi'
          ? 'मैं OkGhumo का 24×7 एडवेंचर रिसेप्शनिस्ट हूँ और 9 भारतीय शहरों में राफ्टिंग, बंजी जंपिंग, पैराग्लाइडिंग, सफारी, कीमतों और सुरक्षा नियमों में मदद करता हूँ। आप कौन-सी एडवेंचर एक्टिविटी देखना चाहेंगे?'
          : lang === 'hinglish'
          ? 'Main OkGhumo ka Adventure Receptionist hoon — river rafting, bungee jumping, giant swing, paragliding, safaris, pricing aur safety rules mein aapki madad kar sakta hoon. Aap kaunsa destination ya activity explore karna chahenge?'
          : 'I am OkGhumo’s Adventure Receptionist across 9 Indian destinations, so I can best help with river rafting, bungee jumping, giant swing, paragliding, safaris, verified pricing, and safety rules. Which destination or activity would you like to explore?',
      toolsUsed: ['concierge_redirect'],
    };
  }

  // 1. Extract party size, weight & budget
  const partySize = extractPartySize(q, priorText);
  const weightKg = extractWeightKg(q);
  const budgetMatch = q.match(/\b(?:under|below|within|max|budget|upto|up to|ke andar|tak)\s*(?:rs\.?|inr|₹)?\s*(\d{3,5})\b/i);
  const budgetMax = budgetMatch ? Number(budgetMatch[1]) : null;

  // 2. Medical / safety check
  if (
    q.includes('pregnan') ||
    q.includes('garbhvati') ||
    q.includes('गर्भवती') ||
    q.includes('heart') ||
    q.includes('epilep') ||
    q.includes('spinal') ||
    q.includes('high bp') ||
    q.includes('दिल')
  ) {
    return {
      reply:
        lang === 'hindi'
          ? 'पहले से बताने के लिए धन्यवाद। सुरक्षा नियमों के तहत प्रेग्नेंसी, हृदय रोग, मिर्गी या स्पाइनल समस्या होने पर व्हाइटवॉटर राफ्टिंग या बंजी जंपिंग ऑटो-अप्रूव नहीं होती। कृपया +91 85118 38237 पर हमारे ऑपरेटर से बात करें — हम त्रिवेणी घाट गंगा आरती की फ्रंट रो सीट (₹500) या प्राइवेट जयपुर हेरिटेज टूर (₹3,000) जैसे सुरक्षित विकल्प सुझाते हैं।'
          : lang === 'hinglish'
          ? 'Upfront batane ke liye shukriya. Safety rules ke mutabik pregnancy, heart, high BP, epilepsy ya spinal condition mein river rafting aur bungee jumps auto-approve nahi hote. Hum ise Base Camp operator (+91 85118 38237) ko escalate karte hain aur gentle options jaise **Triveni Ghat Ganga Aarti Front Row (₹500)** ya **Private Jaipur Heritage Tour (₹3,000)** suggest karte hain.'
          : 'Thank you for disclosing that upfront. For your safety, pregnancy, heart, high BP, epilepsy, and spinal conditions cannot be auto-approved for whitewater rafting or canyon jumps. Our Base Camp operator (+91 85118 38237) reviews such requests personally, and we recommend gentle options like **Front Row Seats at Triveni Ghat Ganga Aarti (₹500)** or a **Private Jaipur Heritage Tour (₹3,000)**.',
      toolsUsed: ['safety_validate', 'operator_escalation'],
    };
  }

  // Weight screening for bungee (MUST preserve uppercase BLOCKED / ALLOWED tokens)
  if (
    weightKg !== null &&
    (combined.includes('bungee') || combined.includes('bungy') || combined.includes('बंजी') || combined.includes('jump'))
  ) {
    if (weightKg < 40) {
      return {
        reply:
          lang === 'hindi'
            ? `Safety Screening (**BLOCKED**): ${weightKg} किलो वजन 83m OG Bungee (₹4,300) की **40 kg न्यूनतम सीमा** से कम है। इसके बजाय आप **Himalayan Giant Swing - 113M (₹1,700 वीडियो सहित, 35–115 kg)** सुरक्षित रूप से आज़मा सकते हैं!`
            : lang === 'hinglish'
            ? `Safety Screening (**BLOCKED**): ${weightKg} kg weight **83 Meters OG Bungee (₹4,300)** ki strict **40 kg minimum limit** se kam hai. Iske badle aap **Himalayan Giant Swing - 113M (₹1,700 with video, 35–115 kg)** safely try kar sakte hain!`
            : `Safety Screening (**BLOCKED**): ${weightKg} kg is below the strict **40 kg minimum** for 83 Meters OG Bungee (₹4,300). You can safely try the **Himalayan Giant Swing - 113M (₹1,700 with video, 35–115 kg)** instead!`,
        toolsUsed: ['safety_validate'],
      };
    }
    if (weightKg > 110) {
      return {
        reply:
          lang === 'hindi'
            ? `Safety Screening (**BLOCKED**): ${weightKg} किलो वजन 83m / 117m Bungee की **110 kg अधिकतम सीमा** से अधिक है। आप **Paramotoring Rishikesh (₹2,799, अधिकतम 130 kg)** या **Manali 65m Bungee (₹3,500, अधिकतम 120 kg)** देख सकते हैं।`
            : lang === 'hinglish'
            ? `Safety Screening (**BLOCKED**): ${weightKg} kg weight 83m / 117m Bungee ki **110 kg maximum limit** se zyada hai. Aap **Paramotoring in Rishikesh (₹2,799, up to 130 kg)** ya **Manali 65m Bungee (₹3,500, up to 120 kg)** dekh sakte hain.`
            : `Safety Screening (**BLOCKED**): ${weightKg} kg exceeds the **110 kg maximum** for 83m / 117m Bungee platforms. You can check **Paramotoring in Rishikesh (₹2,799, up to 130 kg)** or **Manali 65m Bungee (₹3,500, up to 120 kg)**.`,
        toolsUsed: ['safety_validate'],
      };
    }
    return {
      reply:
        lang === 'hindi'
          ? `Safety Screening (**ALLOWED**): ${weightKg} किलो वजन **83 Meters OG Bungee (₹4,300, वीडियो व तपोवन पिकअप सहित)** और **117M Himalayan Bungee (₹4,600)** के 40–110 kg नियमों के लिए योग्य है! लाइव स्लॉट होल्ड करने के लिए सर्वर से जुड़ने के बाद पुनः प्रयास करें या WhatsApp (+91 85118 38237) पर लिखें।`
          : lang === 'hinglish'
          ? `Safety Screening (**ALLOWED**): ${weightKg} kg weight **83 Meters OG Bungee (₹4,300, video & Tapovan pickup included)** aur **117M Himalayan Bungee (₹4,600)** ki 40–110 kg range mein bilkul fit hai! Live slot hold ke liye server connect hone par retry karein ya WhatsApp (+91 85118 38237) par ping karein.`
          : `Safety Screening (**ALLOWED**): ${weightKg} kg meets the 40–110 kg platform window for **83 Meters OG Bungee (₹4,300, video & Tapovan pickup included)** and **117M Himalayan Bungee (₹4,600)**! Retry once live server connection is restored or message WhatsApp (+91 85118 38237) to check live seats.`,
      toolsUsed: ['safety_validate'],
    };
  }

  // 3. Hold / Reserve / Book intent — NEVER fabricate HOLD_* IDs or live inventory offline
  if (
    (q.includes('hold') ||
      q.includes('reserve') ||
      q.includes('book') ||
      q.includes('बुक') ||
      q.includes('होल्ड')) &&
    !q.includes('status')
  ) {
    const isBungee = combined.includes('bungee') || combined.includes('bungy') || combined.includes('बंजी');
    const slot = isBungee
      ? BASE_SLOTS.find((s) => s.slot_id === 'SLOT_BUNGEE_1130')!
      : q.includes('9:00') || q.includes('09:00') || q.includes('9 am')
      ? BASE_SLOTS[0]
      : q.includes('1:00') || q.includes('1 pm')
      ? BASE_SLOTS[2]
      : q.includes('4:30')
      ? BASE_SLOTS[4]
      : BASE_SLOTS[1];

    const perPerson = slot.pricePerPerson.toLocaleString('en-IN');
    const estTotal = (partySize * slot.pricePerPerson).toLocaleString('en-IN');

    return {
      reply:
        lang === 'hindi'
          ? `अभी लाइव बुकिंग सर्वर से कनेक्शन नहीं है, इसलिए मैं लाइव सीट उपलब्धता या 15-मिनट का अस्थायी होल्ड नहीं बना सकता। संदर्भ के लिए **${slot.activityName}** का सत्यापित शुल्क **₹${perPerson} प्रति व्यक्ति** है (${partySize} लोगों के लिए लगभग ₹${estTotal})। कृपया सर्वर जुड़ने पर पुनः प्रयास करें या WhatsApp (+91 85118 38237) पर मैसेज करें।`
          : lang === 'hinglish'
          ? `Abhi live booking server unavailable hai, isliye main live seat availability check ya 15-minute temporary hold place nahi kar sakta. Verified catalog ke hisaab se **${slot.activityName}** ka rate **₹${perPerson} per person** hai (${partySize} logon ke liye approx ₹${estTotal}). Please server reconnect hone par retry karein ya directly WhatsApp (+91 85118 38237) par message karein.`
          : `Live inventory checks and 15-minute provisional seat holds require a live server connection, which is currently unavailable. For reference, **${slot.activityName}** is verified at **₹${perPerson}/person** (estimated ₹${estTotal} for ${partySize} guests). Please retry once connected or message us on WhatsApp (+91 85118 38237) to hold seats.`,
      toolsUsed: ['catalog_lookup'],
    };
  }

  // 3b. Non-swimmer / swimming safety question
  if (q.includes('swim') || q.includes('tairna') || q.includes('तैरना')) {
    return {
      reply:
        lang === 'hindi'
          ? '16 KM शिवपुरी राफ्टिंग (₹1,000 प्रति व्यक्ति) के लिए तैरना आना ज़रूरी नहीं है! हर राफ्ट के साथ इम्पोर्टेड लाइफ जैकेट, हेलमेट, प्रशिक्षित गाइड और सेफ्टी कयाकर रहता है। क्या आप शनिवार के किसी बैच का समय जानना चाहेंगे?'
          : lang === 'hinglish'
          ? 'Nahi, **16 KM River Rafting (₹1,000/person)** ke liye swimming aana zaroori nahi hai! Har raft mein imported life jacket, helmet, certified guide aur safety kayaker saath rehta hai. Kya aap Saturday morning (09:00 AM ya 10:30 AM) ya kitne logon ke liye plan kar rahe hain?'
          : 'Swimming is not mandatory for **16 KM River Rafting (₹1,000/person)**! Every raft includes imported life jackets, helmets, a certified river guide, and a dedicated safety kayaker. How many guests are in your group and which day are you looking at?',
      toolsUsed: ['approved_faq'],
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
          reply:
            lang === 'hindi'
              ? `**${dest.name} (${dest.state})** जल्द ही लॉन्च हो रहा है! तब तक आप **Mussoorie (₹1,500–₹3,500)** या **Tehri Lake (₹4,000 वीडियो सहित)** में टैंडेम पैराग्लाइडिंग देख सकते हैं।`
              : lang === 'hinglish'
              ? `**${dest.name} (${dest.state})** jald launch ho raha hai! Abhi ke liye **Mussoorie (₹1,500–₹3,500)** aur **Tehri Lake (₹4,000 with video)** mein tandem paragliding live hai.`
              : `**${dest.name} (${dest.state})** is launching soon for high-altitude Kangra Valley paragliding! Meanwhile, tandem paragliding is live in **Mussoorie (₹1,500–₹3,500)** and **Tehri Lake (₹4,000 with video)**.`,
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
        reply:
          lang === 'hindi'
            ? `**${dest.name}, ${dest.state}** (${dest.activitiesCount} सत्यापित अनुभव · ${dest.priceFrom}):\n${lines}\n\nऑनलाइन बुकिंग में केवल 10% देकर रिज़र्व कर सकते हैं। आप किस पैकेज और कितने लोगों के लिए योजना बना रहे हैं?`
            : lang === 'hinglish'
            ? `**${dest.name}, ${dest.state}** (${dest.activitiesCount} verified experiences · ${dest.priceFrom}):\n${lines}\n\nSirf 10% pay karke reserve kar sakte hain (24h free cancellation). Aap kaunsi activity aur kitne logon ke liye plan kar rahe hain?`
            : `**${dest.name}, ${dest.state}** (${dest.activitiesCount} verified experiences · ${dest.priceFrom}):\n${lines}\n\nPay only 10% to reserve with 24h free cancellation. Tell me your preferred activity, date, and group size!`,
        toolsUsed: ['catalog_lookup'],
      };
    }
  }

  // 5. Activity keyword match (English + Hinglish + Hindi synonyms)
  const hindiKeywordTokens: Array<[RegExp, string]> = [
    [/राफ्टिंग/i, 'rafting'],
    [/बंजी/i, 'bungee'],
    [/स्विंग/i, 'swing'],
    [/जिपलाइन/i, 'zipline'],
    [/पैराग्लाइडिंग/i, 'paragliding'],
    [/पैरामोटोरिंग/i, 'paramotoring'],
    [/सफारी/i, 'safari'],
    [/आरती/i, 'aarti'],
    [/स्काईडाइव/i, 'skydive'],
  ];
  let expandedQ = q;
  for (const [pat, eng] of hindiKeywordTokens) {
    if (pat.test(text)) expandedQ += ` ${eng}`;
  }

  const actMatches = ACTIVITIES.filter(
    (a) =>
      a.name.toLowerCase().split(/\W+/).some((w) => w.length > 3 && expandedQ.includes(w)) ||
      a.tagline.toLowerCase().split(/\W+/).some((w) => w.length > 4 && expandedQ.includes(w))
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
      reply:
        lang === 'hindi'
          ? `यहाँ सत्यापित OkGhumo पैकेज और शुल्क हैं:\n${lines}\n\nकृपया अपने ग्रुप की संख्या और पसंदीदा दिन बताएं (लाइव स्लॉट होल्ड के लिए सर्वर से कनेक्शन आवश्यक है या WhatsApp +91 85118 38237 पर संपर्क करें)।`
          : lang === 'hinglish'
          ? `Yeh rahe verified OkGhumo rates aur limits:\n${lines}\n\nApna group size aur preferred day/time batayein — live seat check ke liye server reconnect hone par try karein ya WhatsApp (+91 85118 38237) par message karein!`
          : `Here are the verified OkGhumo package rates & limits:\n${lines}\n\nShare your group size and preferred slot — live inventory holds require server connection or WhatsApp (+91 85118 38237).`,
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
        reply:
          lang === 'hindi'
            ? `आपके बजट/तुलना के अनुसार सत्यापित विकल्प:\n${lines}\n\nअपना वजन, शहर और लोगों की संख्या बताएं ताकि मैं सही पैकेज चुनने में मदद कर सकूँ।`
            : lang === 'hinglish'
            ? `Yeh rahi side-by-side verified comparison:\n${lines}\n\nApna weight, city ya group size batayein taaki main best match suggest kar sakoon!`
            : `Here is the side-by-side verified comparison:\n${lines}\n\nTell me your weight, city, or group size and I can help check eligibility!`,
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
      ((q.includes('weight') || q.includes('age') || q.includes('vajan') || q.includes('umr')) && faq.id === 'faq-weight') ||
      ((q.includes('locations') || q.includes('all price')) && faq.id === 'faq-locations-prices')
    ) {
      return {
        reply: faq.a,
        toolsUsed: ['approved_faq'],
      };
    }
  }

  // 7. Default overview across all 9 locations
  if (lang === 'hindi') {
    return {
      reply:
        `नमस्ते! OkGhumo पर **9 शहरों में 252 सत्यापित अनुभव** उपलब्ध हैं (केवल 10% देकर रिज़र्व करें):\n` +
        `• **ऋषिकेश (160):** 16km राफ्टिंग ₹1,000 · 83m OG बंजी ₹4,300 · 117m हिमालयन ₹4,600 · 219m माँ गंगा ₹5,800 · 800m ज़िपलाइन ₹1,900 · गंगा आरती ₹500\n` +
        `• **मसूरी (34):** पैराग्लाइडिंग ₹1,500 · 60m बंजी ₹3,000\n` +
        `• **जयपुर (32):** हेरिटेज टूर ₹3,000 · झालाना लेपर्ड सफारी ₹1,500 · हॉट एयर बलून ₹17,000\n` +
        `• **टिहरी (12):** सिल्वर वॉटर कॉम्बो ₹1,600 · फ्लाईबोर्ड ₹3,500\n` +
        `• **जिम कॉर्बेट (147m ₹5,800) · गोवा (61m ₹3,250) · मनाली (65m ₹3,500) · माउंट आबू स्काईडाइव (₹35,399)**\n\n` +
        `आप किस शहर या एक्टिविटी की जानकारी चाहते हैं?`,
      toolsUsed: ['list_destinations'],
    };
  }

  if (lang === 'hinglish') {
    return {
      reply:
        `Namaste! OkGhumo par **9 destinations mein 252 verified experiences** available hain (sirf 10% pay karke reserve karein):\n` +
        `• **Rishikesh (160):** 16km Rafting ₹1,000 · 83m OG Bungee ₹4,300 · 117m Himalayan ₹4,600 · 219m Maa Ganga ₹5,800 · 800m Zipline ₹1,900 · Ganga Aarti ₹500\n` +
        `• **Mussoorie (34):** Paragliding ₹1,500 · 60m Bungee ₹3,000\n` +
        `• **Jaipur (32):** Heritage Tour ₹3,000 · Jhalana Leopard Safari ₹1,500 · Hot Air Balloon ₹17,000\n` +
        `• **Tehri (12):** Silver Water Combo ₹1,600 · Flyboard ₹3,500\n` +
        `• **Jim Corbett (147m ₹5,800) · Goa (61m ₹3,250) · Manali (65m ₹3,500) · Mount Abu Skydive (₹35,399)**\n\n` +
        `Aap kaunsi city, activity ya group size ke liye details dekhna chahenge?`,
      toolsUsed: ['list_destinations'],
    };
  }

  return {
    reply:
      `Namaste! We offer **252 verified experiences across 9 destinations** (pay just 10% to reserve):\n` +
      `• **Rishikesh (160):** 16km Rafting ₹1,000 · 83m OG Bungee ₹4,300 · 117m Himalayan ₹4,600 · 219m Maa Ganga ₹5,800 · 800m Zipline ₹1,900 · Ganga Aarti ₹500\n` +
      `• **Mussoorie (34):** Paragliding ₹1,500 · 60m Bungee ₹3,000\n` +
      `• **Jaipur (32):** Heritage Tour ₹3,000 · Jhalana Leopard Safari ₹1,500 · Hot Air Balloon ₹17,000\n` +
      `• **Tehri (12):** Silver Water Combo ₹1,600 · Flyboard ₹3,500\n` +
      `• **Jim Corbett (147m ₹5,800) · Goa (61m ₹3,250) · Manali (65m ₹3,500) · Mount Abu Skydive (₹35,399)**\n\n` +
      `Which city, activity, or group size would you like to explore?`,
    toolsUsed: ['list_destinations'],
  };
}
