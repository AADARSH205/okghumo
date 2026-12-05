import type { Point } from '../components/TopographySvg';

export interface ActivityCardData {
  activity_id: string;
  name: string;
  tagline: string;
  pricePerPerson: number;
  ageRange: string;
  weightRange: string;
  groupRule: string;
  grade: string;
  image: string;
  prompt: string;
}

export interface BaseSlotData {
  slot_id: string;
  activity_id: string;
  activityName: string;
  label: string;
  dayLabel: string;
  timeShort: string;
  meridiem: string;
  capacity: number;
  available: number;
  pricePerPerson: number;
  image: string;
  holdPrompt: string;
}

export interface HeroWaypoint {
  id: string;
  label: string;
  x: number;
  y: number;
  major?: boolean;
}

export interface HeroPostcard {
  id: string;
  caption: string;
  image: string;
  left: string;
  top: string;
  rotate: string;
}

export interface MosaicZone {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  prompt: string;
}

export interface RiverRouteStop {
  id: string;
  step: string;
  name: string;
  km: string;
  summary: string;
  tags: string[];
  x: number;
  y: number;
}

export interface TripStyleCard {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  image: string;
}

export interface PromiseCard {
  id: string;
  title: string;
  body: string;
  icon: 'shield' | 'clock' | 'waves' | 'mic' | 'compass' | 'check';
}

export interface TravellerPostcard {
  id: string;
  quote: string;
  note: string;
  author: string;
  trip: string;
  rating: string;
  stampTop: string;
  stampValue: string;
  rotate: string;
}

export interface FieldStory {
  id: string;
  title: string;
  excerpt: string;
  date: string;
  readTime: string;
  image: string;
}

export interface CalendarMonth {
  month: string;
  departures: number;
  heightPct: number;
  closed?: boolean;
  note: string;
}

export interface SafetyFaqItem {
  id: string;
  q: string;
  a: string;
}

export const ACTIVITIES: ActivityCardData[] = [
  {
    activity_id: 'ACT_RAFTING_16KM',
    name: '16km Shivpuri River Rafting',
    tagline: 'Roller Coaster, Golf Course & Club House rapids into Laxman Jhula.',
    pricePerPerson: 1500,
    ageRange: '14–60 yrs',
    weightRange: '35–120 kg',
    groupRule: 'Max 6/raft',
    grade: 'Grade III+',
    image: '/media/rafting-shivpuri.svg',
    prompt: 'Check 16km Shivpuri rafting availability for Saturday morning',
  },
  {
    activity_id: 'ACT_BUNGEE_83M',
    name: '83m Jumpin Heights Bungee',
    tagline: 'India’s highest fixed-platform canyon leap at Mohanchatti gorge.',
    pricePerPerson: 3700,
    ageRange: '14–50 yrs',
    weightRange: '40–110 kg strict',
    groupRule: 'Solo jump',
    grade: '83m Canyon',
    image: '/media/bungee-rishikesh.svg',
    prompt: 'Check 83m Jumpin Heights bungee eligibility and slots',
  },
  {
    activity_id: 'ACT_GIANT_SWING',
    name: 'Giant Swing',
    tagline: 'Pendulum canyon arc from the same 83m platform—solo or tandem.',
    pricePerPerson: 3500,
    ageRange: '14–55 yrs',
    weightRange: '35–115 kg',
    groupRule: 'Solo/Tandem',
    grade: '83m Arc',
    image: '/media/giant-swing.svg',
    prompt: 'Check Giant Swing availability and weight rules for Saturday',
  },
  {
    activity_id: 'ACT_CLIFF_CAMP',
    name: 'Riverside Cliff & Camp Experience',
    tagline: 'Gentle Ganga sandbank, guided nature walk, and evening bonfire.',
    pricePerPerson: 1200,
    ageRange: '8–70 yrs',
    weightRange: '20–130 kg',
    groupRule: 'Gentle/Family',
    grade: 'All ages',
    image: '/media/riverside-camp.svg',
    prompt: 'Tell me about Riverside Cliff & Camp Experience for family',
  },
];

export const BASE_SLOTS: BaseSlotData[] = [
  {
    slot_id: 'SLOT_RAFT_0900',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16km Shivpuri River Rafting',
    label: 'Sat 09:00 AM',
    dayLabel: 'Saturday',
    timeShort: '09:00',
    meridiem: 'Sat AM',
    capacity: 12,
    available: 10,
    pricePerPerson: 1500,
    image: '/media/rafting-shivpuri.svg',
    holdPrompt: 'Hold 4 seats for Sat 09:00 AM 16km Shivpuri rafting',
  },
  {
    slot_id: 'SLOT_RAFT_1030',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16km Shivpuri River Rafting',
    label: 'Sat 10:30 AM',
    dayLabel: 'Saturday',
    timeShort: '10:30',
    meridiem: 'Sat AM',
    capacity: 12,
    available: 9,
    pricePerPerson: 1500,
    image: '/media/rafting-shivpuri.svg',
    holdPrompt: 'Please hold 6 seats for 10:30 AM rafting',
  },
  {
    slot_id: 'SLOT_RAFT_1300',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16km Shivpuri River Rafting',
    label: 'Sat 01:00 PM',
    dayLabel: 'Saturday',
    timeShort: '01:00',
    meridiem: 'Sat PM',
    capacity: 12,
    available: 3,
    pricePerPerson: 1500,
    image: '/media/rafting-shivpuri.svg',
    holdPrompt: 'Hold 3 seats at 1:00 PM for 16km Shivpuri rafting',
  },
  {
    slot_id: 'SLOT_RAFT_1500',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16km Shivpuri River Rafting',
    label: 'Sat 03:00 PM',
    dayLabel: 'Saturday',
    timeShort: '03:00',
    meridiem: 'Sat PM',
    capacity: 12,
    available: 1,
    pricePerPerson: 1500,
    image: '/media/rafting-shivpuri.svg',
    holdPrompt: 'Check Sat 03:00 PM rafting availability',
  },
  {
    slot_id: 'SLOT_RAFT_1630',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16km Shivpuri River Rafting',
    label: 'Sat 04:30 PM',
    dayLabel: 'Saturday',
    timeShort: '04:30',
    meridiem: 'Sat PM',
    capacity: 12,
    available: 6,
    pricePerPerson: 1500,
    image: '/media/rafting-shivpuri.svg',
    holdPrompt: 'Hold 4 seats for Sat 04:30 PM rafting',
  },
  {
    slot_id: 'SLOT_RAFT_SUN_0900',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16km Shivpuri River Rafting',
    label: 'Sun 09:00 AM',
    dayLabel: 'Sunday',
    timeShort: '09:00',
    meridiem: 'Sun AM',
    capacity: 12,
    available: 4,
    pricePerPerson: 1500,
    image: '/media/rafting-shivpuri.svg',
    holdPrompt: 'Hold 4 seats for Sun 09:00 AM rafting',
  },
  {
    slot_id: 'SLOT_BUNGEE_1130',
    activity_id: 'ACT_BUNGEE_83M',
    activityName: '83m Jumpin Heights Bungee',
    label: 'Sat 11:30 AM Bungee',
    dayLabel: 'Saturday',
    timeShort: '11:30',
    meridiem: 'Sat AM',
    capacity: 10,
    available: 6,
    pricePerPerson: 3700,
    image: '/media/bungee-rishikesh.svg',
    holdPrompt: 'Hold 2 seats for Sat 11:30 AM 83m bungee (weights 62kg, 68kg)',
  },
];

export const HERO_WAYPOINTS: HeroWaypoint[] = [
  { id: 'wp-devprayag', label: 'Devprayag', x: 180, y: 195 },
  { id: 'wp-kaudiyala', label: 'Kaudiyala', x: 380, y: 270 },
  { id: 'wp-byasi', label: 'Byasi', x: 560, y: 230 },
  { id: 'wp-shivpuri', label: 'Shivpuri · 16km Start', x: 760, y: 310, major: true },
  { id: 'wp-golf', label: 'Golf Course Rapid', x: 930, y: 245 },
  { id: 'wp-mohanchatti', label: 'Mohanchatti · 83m', x: 1110, y: 325, major: true },
  { id: 'wp-tapovan', label: 'Tapovan Base', x: 1265, y: 265, major: true },
  { id: 'wp-laxman', label: 'Laxman Jhula', x: 1410, y: 350 },
];

export const HERO_ROUTE_POINTS: Point[] = HERO_WAYPOINTS.map(({ x, y }) => ({ x, y }));

export const HERO_POSTCARDS: HeroPostcard[] = [
  {
    id: 'pc-1',
    caption: 'Shivpuri · Grade III+',
    image: '/media/rafting-shivpuri.svg',
    left: '6%',
    top: '13%',
    rotate: '-6deg',
  },
  {
    id: 'pc-2',
    caption: '83m Mohanchatti',
    image: '/media/bungee-rishikesh.svg',
    left: '26%',
    top: '10%',
    rotate: '4deg',
  },
  {
    id: 'pc-3',
    caption: 'Canyon Swing',
    image: '/media/giant-swing.svg',
    left: '48%',
    top: '15%',
    rotate: '-3deg',
  },
  {
    id: 'pc-4',
    caption: 'Byasi Sandbank',
    image: '/media/riverside-camp.svg',
    left: '67%',
    top: '11%',
    rotate: '5deg',
  },
  {
    id: 'pc-5',
    caption: 'Tapovan Ghats',
    image: '/media/tapovan-ghats.svg',
    left: '74%',
    top: '44%',
    rotate: '-4deg',
  },
];

export const MOSAIC_ZONES: MosaicZone[] = [
  {
    id: 'mz-shivpuri',
    title: 'Shivpuri 16km Run',
    subtitle: '5 weekend slots · ₹1,500/person',
    image: '/media/rafting-shivpuri.svg',
    prompt: 'Check Saturday 16km Shivpuri rafting slots for 4 people',
  },
  {
    id: 'mz-bungee',
    title: 'Mohanchatti 83m',
    subtitle: 'Strict 40–110 kg · ₹3,700',
    image: '/media/bungee-rishikesh.svg',
    prompt: 'Check 83m Jumpin Heights bungee eligibility and slots',
  },
  {
    id: 'mz-swing',
    title: 'Giant Swing',
    subtitle: 'Solo or tandem · ₹3,500',
    image: '/media/giant-swing.svg',
    prompt: 'Check Giant Swing availability for 2 people',
  },
  {
    id: 'mz-camp',
    title: 'Riverside Cliff Camp',
    subtitle: 'All ages 8–70 · ₹1,200',
    image: '/media/riverside-camp.svg',
    prompt: 'Tell me about Riverside Cliff & Camp Experience',
  },
  {
    id: 'mz-tapovan',
    title: 'Tapovan Base',
    subtitle: '30 min early reporting',
    image: '/media/tapovan-ghats.svg',
    prompt: 'How early should we arrive at Tapovan base camp?',
  },
  {
    id: 'mz-drybag',
    title: 'Dry Bags & Gear',
    subtitle: 'Life jackets & helmets included',
    image: '/media/rafting-shivpuri.svg',
    prompt: 'Are dry bags and life jackets included in rafting?',
  },
  {
    id: 'mz-sunday',
    title: 'Sunday 09:00 AM',
    subtitle: '4 seats left · Sunrise batch',
    image: '/media/planner-map.svg',
    prompt: 'Hold 4 seats for Sun 09:00 AM rafting',
  },
  {
    id: 'mz-safety',
    title: 'Safety Screening',
    subtitle: 'Age, weight & medical gate',
    image: '/media/bungee-rishikesh.svg',
    prompt: 'What are the safety rules for rafting and bungee?',
  },
];

export const RIVER_ROUTE_STOPS: RiverRouteStop[] = [
  {
    id: 'rs-1',
    step: '01',
    name: 'Tapovan Reporting Base',
    km: 'KM 0 · 06:30 AM',
    summary: 'Weight check, helmet & certified PFD fitting, and dry-bag handoff 30 minutes prior.',
    tags: ['Briefing', 'Dry bag included', 'Laxman Jhula Rd'],
    x: 105,
    y: 110,
  },
  {
    id: 'rs-2',
    step: '02',
    name: 'Shivpuri Put-In Beach',
    km: 'KM 2 · Put-in',
    summary: 'Safety paddle commands on calm eddy water; max 6 guests + lead guide per raft.',
    tags: ['Max 6/raft', '14–60 yrs', '35–120 kg'],
    x: 195,
    y: 195,
  },
  {
    id: 'rs-3',
    step: '03',
    name: 'Roller Coaster & Golf Course',
    km: 'KM 7 · Grade III+',
    summary: 'Continuous emerald standing waves and tight guide-called high-sides through the gorge.',
    tags: ['Grade III+', 'Core rapid', 'Helmet locked'],
    x: 285,
    y: 295,
  },
  {
    id: 'rs-4',
    step: '04',
    name: 'Mohanchatti Jump Ridge',
    km: 'KM 10 · 83m Canyon',
    summary: 'Side spur to the fixed bungee & giant swing platform—40–110 kg verified at the deck.',
    tags: ['83m Bungee ₹3,700', '40–110 kg strict', 'Giant Swing ₹3,500'],
    x: 385,
    y: 255,
  },
  {
    id: 'rs-5',
    step: '05',
    name: 'Club House & Cliff Jump',
    km: 'KM 13 · Sandbank',
    summary: 'Optional body-surfing eddy and gentle riverside cliff & camp trail for mixed families.',
    tags: ['Camp alt ₹1,200', 'Body surf', '8–70 yrs camp'],
    x: 445,
    y: 390,
  },
  {
    id: 'rs-6',
    step: '06',
    name: 'NIM Beach Take-Out',
    km: 'KM 16 · Finish',
    summary: 'Gear return near Laxman Jhula, hot chai, and shuttle back to Tapovan base camp.',
    tags: ['16 km complete', 'Shuttle back', 'Zero hidden fees'],
    x: 505,
    y: 495,
  },
];

export const TRIP_STYLES: TripStyleCard[] = [
  {
    id: 'ts-whitewater',
    tag: '01 · Rapid Run',
    title: 'Whitewater Classic',
    subtitle: '16km Shivpuri Grade III+ in 6-seat rafts with certified river guides.',
    image: '/media/rafting-shivpuri.svg',
  },
  {
    id: 'ts-vertical',
    tag: '02 · Vertical',
    title: '83m Freefall',
    subtitle: 'Mohanchatti canyon bungee and pendulum swing with scale-verified harness checks.',
    image: '/media/bungee-rishikesh.svg',
  },
  {
    id: 'ts-tandem',
    tag: '03 · Dual Arc',
    title: 'Tandem Swing',
    subtitle: 'Share the 83m canyon sweep side-by-side; 35–115 kg cleared.',
    image: '/media/giant-swing.svg',
  },
  {
    id: 'ts-family',
    tag: '04 · Gentle',
    title: 'Cliff & Camp',
    subtitle: 'Low-impact Ganga sandbank walk and bonfire for 8–70 yrs or cautious guests.',
    image: '/media/riverside-camp.svg',
  },
  {
    id: 'ts-sunrise',
    tag: '05 · Early Wave',
    title: 'First Light Batch',
    subtitle: 'Sat & Sun 09:00 AM glass-water starts before highway traffic arrives.',
    image: '/media/tapovan-ghats.svg',
  },
  {
    id: 'ts-group',
    tag: '06 · Squad Hold',
    title: '6→9 Group Resize',
    subtitle: 'Atomic seat holds that resize cleanly without losing your original batch.',
    image: '/media/planner-map.svg',
  },
];

export const KEY_METRICS = [
  { value: '82', label: 'Weekend batch seats across 7 seeded departures' },
  { value: '15 min', label: 'No-payment temporary hold window backed by MongoDB' },
  { value: '40 kg', label: 'Hard platform safety floor for 83m Jumpin Heights Bungee' },
  { value: '24×7', label: 'Hinglish & English AI receptionist with zero invented prices' },
];

export const OKGHUMO_PROMISES: PromiseCard[] = [
  {
    id: 'pr-1',
    title: 'Server-Verified Safety Gates',
    body: 'Under-40 kg bungee requests block automatically and medical disclosures escalate to the owner—never guessed by an LLM.',
    icon: 'shield',
  },
  {
    id: 'pr-2',
    title: 'Atomic 15-Minute Seat Holds',
    body: 'Holds decrement live slot inventory in a transaction and resize cleanly from 6 to 9 guests when friends join.',
    icon: 'clock',
  },
  {
    id: 'pr-3',
    title: 'Honest Provisional Language',
    body: 'Temporary holds are clearly labelled unconfirmed until base camp finalizes—verified against claim snapshots.',
    icon: 'check',
  },
  {
    id: 'pr-4',
    title: 'Hinglish & English Voice Ready',
    body: 'Consent-first voice and chat reception in natural Hinglish or English with full transcript auditability.',
    icon: 'mic',
  },
  {
    id: 'pr-5',
    title: 'Monsoon & Batch Recovery',
    body: 'When a 3 PM rapid batch cancels for high water, DNC preferences stay respected while eligible guests shift slots.',
    icon: 'waves',
  },
  {
    id: 'pr-6',
    title: 'Zero Unapproved Knowledge',
    body: 'Unanswered guest questions like GoPro rentals go straight to the owner approval queue instead of hallucinated answers.',
    icon: 'compass',
  },
];

export const TRAVELLER_POSTCARDS: TravellerPostcard[] = [
  {
    id: 'tp-1',
    quote: 'Resized from 6 to 9 seats mid-drive without losing 10:30 AM.',
    note: 'Three cousins joined last minute past Meerut. The AI checked live capacity, resized our hold cleanly, and had our dry bags waiting at Tapovan.',
    author: 'Rohit Verma',
    trip: 'Sat 10:30 AM · 16km Rafting',
    rating: '★★★★★',
    stampTop: 'Holds',
    stampValue: '6→9',
    rotate: '-2deg',
  },
  {
    id: 'tp-2',
    quote: 'Stopped my younger brother at 38 kg before we drove to Mohanchatti.',
    note: 'Instead of finding out at the jump scale, the receptionist flagged the 40 kg bungee rule upfront and suggested Giant Swing (35 kg min).',
    author: 'Kabir Das',
    trip: '83m Bungee Screening',
    rating: '★★★★★',
    stampTop: 'Safety',
    stampValue: '40kg',
    rotate: '1.8deg',
  },
  {
    id: 'tp-3',
    quote: 'Escalated my pregnancy note straight to the camp owner.',
    note: 'No generic bot pushiness—held off on rafting, routed to the operator, and set up the riverside cliff & bonfire evening instead.',
    author: 'Meera Joshi',
    trip: 'Riverside Cliff & Camp',
    rating: '★★★★★',
    stampTop: 'Care',
    stampValue: 'Esc',
    rotate: '-1.2deg',
  },
  {
    id: 'tp-4',
    quote: 'Respected Do-Not-Call when the 3 PM batch shifted.',
    note: 'Got a clear WhatsApp update when water levels rose at 3 PM—zero unwanted phone calls while travelling.',
    author: 'Vikram Singh',
    trip: 'Sat 03:00 PM · Batch Shift',
    rating: '★★★★★',
    stampTop: 'DNC',
    stampValue: 'OK',
    rotate: '2.2deg',
  },
];

export const FIELD_STORIES: FieldStory[] = [
  {
    id: 'fs-1',
    title: 'Why 30 minutes at Tapovan matters before you touch an oar',
    excerpt: 'Helmet chin-straps, PFD buckle checks, and shared guide dry-bag packing keep the Shivpuri put-in calm even on busy Saturdays.',
    date: 'Field Note 01',
    readTime: '3 min read',
    image: '/media/tapovan-ghats.svg',
  },
  {
    id: 'fs-2',
    title: 'How the 40 kg Mohanchatti scale rule saves wasted canyon drives',
    excerpt: 'Fixed-cord bungee rebound physics require strict 40–110 kg bands. Pre-screening online prevents heartbreak at the cliff edge.',
    date: 'Field Note 02',
    readTime: '4 min read',
    image: '/media/bungee-rishikesh.svg',
  },
  {
    id: 'fs-3',
    title: 'Reading Ganga flow from October emerald to monsoon closure',
    excerpt: 'Why Jul–Sep stays locked under MONSOON_CLOSED while Oct–Jun unlocks crystal Class III+ lines from Shivpuri to NIM Beach.',
    date: 'Field Note 03',
    readTime: '3 min read',
    image: '/media/planner-map.svg',
  },
];

export const RIVER_CALENDAR_MONTHS: CalendarMonth[] = [
  { month: 'Jan', departures: 18, heightPct: 54, note: 'Crisp winter water' },
  { month: 'Feb', departures: 24, heightPct: 68, note: 'Clear canyon mornings' },
  { month: 'Mar', departures: 32, heightPct: 86, note: 'Peak spring rapids' },
  { month: 'Apr', departures: 36, heightPct: 95, note: 'High weekend demand' },
  { month: 'May', departures: 38, heightPct: 100, note: 'Warmest snowmelt flow' },
  { month: 'Jun', departures: 26, heightPct: 72, note: 'Pre-monsoon final weeks' },
  { month: 'Jul', departures: 0, heightPct: 14, closed: true, note: 'MONSOON_CLOSED' },
  { month: 'Aug', departures: 0, heightPct: 14, closed: true, note: 'MONSOON_CLOSED' },
  { month: 'Sep', departures: 0, heightPct: 14, closed: true, note: 'MONSOON_CLOSED' },
  { month: 'Oct', departures: 34, heightPct: 90, note: 'Post-monsoon reopen' },
  { month: 'Nov', departures: 30, heightPct: 82, note: 'Emerald Grade III+' },
  { month: 'Dec', departures: 22, heightPct: 62, note: 'Winter weekend batches' },
];

export const SAFETY_FAQS: SafetyFaqItem[] = [
  {
    id: 'faq-weight',
    q: 'Why is 83m Jumpin Heights Bungee strict about the 40 kg minimum weight?',
    a: 'Cord tension at the Mohanchatti 83m platform requires 40–110 kg strictly verified on the jump deck scale. Guests between 35–39 kg are automatically offered the Giant Swing (35–115 kg) instead.',
  },
  {
    id: 'faq-age',
    q: 'What are the age limits and guardian rules for under-18 guests?',
    a: 'Rafting, 83m Bungee, and Giant Swing require ages 14+ (up to 60/50/55 yrs), and any participant under 18 must have a parent or guardian present. Riverside Cliff & Camp welcomes ages 8–70.',
  },
  {
    id: 'faq-medical',
    q: 'How are pregnancy or medical disclosures handled?',
    a: 'Pregnancy, heart conditions, epilepsy, or spinal injuries are never approved automatically. The AI receptionist pauses the hold, escalates to the camp owner for review, and suggests gentle Riverside Cliff & Camp options.',
  },
  {
    id: 'faq-hold',
    q: 'Is a temporary seat hold a confirmed booking, and how long does it last?',
    a: 'No—a temporary hold locks live seats for 15 minutes with zero payment today so your group can coordinate, and is explicitly marked unconfirmed until finalized by base camp.',
  },
  {
    id: 'faq-monsoon',
    q: 'What happens during monsoon closure or a 3 PM high-water batch shift?',
    a: 'From July through September the river corridor is MONSOON_CLOSED (0 departures). If a live Saturday slot such as 3:00 PM is cancelled for high water, the Command Center previews capacity-safe rebookings while respecting Do-Not-Call flags.',
  },
];
