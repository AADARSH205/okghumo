/** Plain-English labels, status text, and helper descriptions for the Saturday Command Center. */

export const TAB_HELP: Record<
  | 'overview'
  | 'bookings'
  | 'promises'
  | 'operations'
  | 'rescue'
  | 'roster'
  | 'channels'
  | 'live_chat'
  | 'gaps'
  | 'claims'
  | 'calculator'
  | 'analytics',
  { title: string; whatItDoes: string }
> = {
  overview: {
    title: 'Business Command Overview',
    whatItDoes: 'See smart operational alerts, live activity across channels, today’s trips, quick actions, and real revenue & conversion insights.',
  },
  bookings: {
    title: 'Bookings & Customers Directory',
    whatItDoes: 'Search and filter every booking by status, day, booking ID, guest name, or phone, and open full guest profiles in one click.',
  },
  promises: {
    title: "Today's To-Do & Promises",
    whatItDoes: 'See guests waiting for a call back, unconfirmed 15-minute seat holds, and safety alerts that need your decision.',
  },
  operations: {
    title: 'Trips & Live Seats',
    whatItDoes: 'Check how many seats are booked, held, or free on each trip today, and handle guests who asked for help.',
  },
  rescue: {
    title: 'Cancelled Trips & Moving Guests',
    whatItDoes: 'When bad weather cancels a trip, move affected guests to another open time slot or track their Trip Pass.',
  },
  roster: {
    title: 'Guest Check-In & Safety Roster',
    whatItDoes: 'Check guests in at the river base and clear safety reviews after guides verify age, weight, and medical forms.',
  },
  channels: {
    title: 'Voice & WhatsApp Operations',
    whatItDoes: 'Monitor LiveKit + Gemini Live voice status, WhatsApp message deliveries, recent voice sessions, and channel health.',
  },
  live_chat: {
    title: 'Support Messages',
    whatItDoes: 'Read live customer chats from the website widget, pause AI auto-replies, and reply yourself when needed.',
  },
  gaps: {
    title: 'Teach AI New Answers',
    whatItDoes: 'Review questions the AI could not answer yet and save your approved answer as a permanent rule.',
  },
  claims: {
    title: 'AI Fact Check',
    whatItDoes: 'Audit every price, slot, and safety rule the AI promised to make sure nothing was guessed or invented.',
  },
  calculator: {
    title: 'Savings Calculator',
    whatItDoes: 'Estimate how many missed Saturday bookings could be saved with 24×7 AI enquiry handling.',
  },
  analytics: {
    title: 'Profit & Growth Analytics',
    whatItDoes: 'Track booking revenue, activity profit margins, seat occupancy, channels, and record direct operating expenses.',
  },
};

export function formatSlotStatus(status: string, available: number): { label: string; pillClass: string } {
  const s = (status || '').toUpperCase();
  if (s === 'CANCELLED_WEATHER' || s === 'CANCELLED') {
    return { label: 'Cancelled (Weather)', pillClass: 'full' };
  }
  if (available <= 0 || s === 'FULL') {
    return { label: 'No Seats Free', pillClass: 'full' };
  }
  if (available <= 4 || s === 'LOW') {
    return { label: `${available} Seats Left`, pillClass: 'low' };
  }
  return { label: 'Seats Available', pillClass: 'ok' };
}

export function formatTriageGroup(group: string): { label: string; pillClass: string } {
  const g = (group || '').toUpperCase();
  if (g === 'NEEDS_OWNER_CALL') return { label: 'Needs Your Call', pillClass: 'low' };
  if (g === 'SAFETY_BLOCKED') return { label: 'Stopped for Safety', pillClass: 'full' };
  return { label: 'Handled by AI', pillClass: 'ok' };
}

export function formatTriageStatus(status: string): string {
  const s = (status || '').toUpperCase();
  if (s === 'OPEN') return 'Waiting';
  if (s === 'ASSIGNED') return 'Assigned to Owner';
  if (s === 'RESOLVED') return 'Completed';
  return s;
}

export function formatRescueStatus(status: string): { label: string; pillClass: string } {
  const s = (status || '').toUpperCase();
  if (s === 'REBOOKED') return { label: 'Moved to New Trip', pillClass: 'ok' };
  if (s === 'CALLBACK_REQUESTED') return { label: 'Needs Callback', pillClass: 'low' };
  if (s === 'DELIVERY_FAILED') return { label: 'WhatsApp Failed', pillClass: 'full' };
  if (s === 'PENDING_RESPONSE') return { label: 'Waiting on Guest', pillClass: 'glacier' };
  return { label: s.replace(/_/g, ' '), pillClass: 'glacier' };
}

export function formatSafetyClearance(status: string): { label: string; pillClass: string; isBad?: boolean } {
  const s = (status || '').toUpperCase();
  if (s === 'CLEARED') return { label: 'Cleared to Go', pillClass: 'ok' };
  if (s === 'PENDING_REVIEW') return { label: 'Needs Guide Check', pillClass: 'low' };
  if (s === 'RESTRICTED') return { label: 'Not Eligible (Safety)', pillClass: 'full', isBad: true };
  if (s === 'NOT_SUBMITTED') return { label: 'Form Not Filled', pillClass: 'glacier' };
  return { label: s.replace(/_/g, ' '), pillClass: 'glacier' };
}

export function formatCheckInStatus(status: string): string {
  const s = (status || '').toUpperCase();
  if (s === 'CHECKED_IN') return 'Checked In';
  if (s === 'NOT_CHECKED_IN') return 'Not Checked In';
  return s.replace(/_/g, ' ');
}

export function formatClaimStatus(status: string): { label: string; pillClass: string } {
  const s = (status || '').toUpperCase();
  if (s === 'VERIFIED') return { label: 'Verified Fact', pillClass: 'ok' };
  if (s === 'NEEDS_REVIEW') return { label: 'Needs Review', pillClass: 'low' };
  return { label: 'Not Supported', pillClass: 'full' };
}
