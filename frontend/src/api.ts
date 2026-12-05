export interface HealthReady {
  status: string;
  backend: { status: string; mode: string };
  database: { status: string; replica_set: boolean };
  voice_bolna: { configured: boolean; mode: string; status: string };
  whatsapp?: { configured: boolean; provider: string; mode: string; business_number: string };
  llm: { gemini_configured: boolean; groq_configured: boolean; fallback: string };
}

export interface SlotItem {
  slot_id: string;
  activity_id: string;
  label: string;
  day_label: string;
  capacity: number;
  confirmed_seats: number;
  held_seats: number;
  available: number;
  price_per_person: number;
  status: string;
}

export interface TriageItem {
  triage_id: string;
  lead_id: string;
  customer_name: string;
  customer_phone: string;
  requested_activity: string;
  original_enquiry: string;
  ai_summary: string;
  what_was_promised: string;
  what_remains_unresolved: string;
  why_human_needed: string;
  group: 'NEEDS_OWNER_CALL' | 'AUTO_HANDLED' | 'SAFETY_BLOCKED';
  reason_code: string;
  status: 'OPEN' | 'ASSIGNED' | 'RESOLVED';
  assigned_to: string | null;
  estimated_value_inr: number;
  created_at: string;
}

export interface KnowledgeGap {
  gap_id: string;
  question: string;
  affected_enquiries: string[];
  occurrence_count: number;
  status: 'PENDING' | 'APPROVED';
  draft_answer: string | null;
  created_at: string;
}

export interface ApprovedFAQ {
  faq_id: string;
  question: string;
  answer: string;
  approver: string;
  version: number;
  status: string;
  approved_at: string;
}

export interface ClaimEvidence {
  claim_id: string;
  conversation_id: string;
  lead_id: string;
  claim_text: string;
  claim_category: string;
  claimed_status: string | null;
  evidence_ref: string;
  verification_status: 'VERIFIED' | 'UNSUPPORTED' | 'NEEDS_REVIEW';
  verification_reason: string;
  claim_timestamp: string;
}

export interface DashboardState {
  operator: { operator_id: string; name: string; hub_city: string; river_status: string };
  metrics: {
    total_enquiries: number;
    needs_owner_call: number;
    auto_handled: number;
    safety_blocked: number;
    active_holds: number;
    confirmed_bookings: number;
    seats_filled_pct: number;
  };
  slots: SlotItem[];
  triage_items: TriageItem[];
  knowledge_gaps: KnowledgeGap[];
  approved_faqs: ApprovedFAQ[];
  claim_evidence: ClaimEvidence[];
}

export const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

async function req<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || data.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => req<HealthReady>('/api/health/ready'),
  voiceReadiness: () =>
    req<{ mode: string; bolna_configured: boolean; consent_prompts: Record<string, string>; recorded_fallback_available: boolean }>(
      '/api/voice/readiness'
    ),
  whatsappReadiness: () =>
    req<{
      mode: string;
      provider: string;
      configured: boolean;
      business_number: string;
      wa_me_base: string;
      dnc_safe_channel: boolean;
    }>('/api/whatsapp/readiness'),
  whatsappInbound: (body: { from_phone: string; profile_name: string; text: string; message_id?: string }) =>
    req<{
      status: string;
      message_id: string;
      session_id: string;
      lead_id: string;
      customer_name: string;
      from_phone: string;
      channel: string;
      provider: string;
      reply: string;
      tools_used: string[];
      action_result: Record<string, unknown>;
      claim_recorded: ClaimEvidence | null;
    }>('/api/whatsapp/inbound', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  sendOwnerWhatsApp: (
    token: string,
    body: { lead_id?: string; triage_id?: string; to_phone?: string; text: string; template_name?: string }
  ) =>
    req<{
      status: string;
      channel: string;
      dnc_compliant: boolean;
      to_phone: string;
      wa_me_url: string;
      triage_status: string | null;
    }>('/api/whatsapp/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
  startVoiceSession: (body: { phone: string; name: string; consent_given: boolean; consent_lang: string }) =>
    req<{ session_id: string; session_token: string; lead_id: string; voice_mode: string }>('/api/voice/session', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createConversation: (body: { phone: string; name: string; channel?: string }) =>
    req<{ session_id: string; session_token: string; lead_id: string; customer_name: string }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  sendMessage: (sessionId: string, token: string, text: string) =>
    req<{
      session_id: string;
      lead_id: string;
      reply: string;
      tools_used: string[];
      action_result: Record<string, unknown>;
      claim_recorded: ClaimEvidence | null;
    }>(`/api/conversations/${sessionId}/messages`, {
      method: 'POST',
      headers: { 'X-Session-Token': token },
      body: JSON.stringify({ text }),
    }),
  ownerLogin: (username: string, password: string) =>
    req<{ access_token: string; owner_username: string; operator_id: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  dashboardState: (token: string) =>
    req<DashboardState>('/api/dashboard/state', {
      headers: { Authorization: `Bearer ${token}` },
    }),
  customerDetail: (token: string, leadId: string) =>
    req<Record<string, unknown>>(`/api/dashboard/customers/${leadId}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  resetDemo: (token: string) =>
    req<{ status: string }>('/api/demo/reset', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),
  toggleWeather: (token: string, river_status: 'OPEN' | 'WARNING_HOLD' | 'MONSOON_CLOSED') =>
    req<{ status: string; river_status: string }>('/api/demo/weather', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ river_status }),
    }),
  assignTriage: (token: string, triageId: string, assigned_to: string) =>
    req(`/api/triage/${triageId}/assign`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ assigned_to }),
    }),
  resolveTriage: (token: string, triageId: string, note: string) =>
    req(`/api/triage/${triageId}/resolve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ note, action: 'MARK_RESOLVED' }),
    }),
  outboundOutcome: (token: string, triageId: string, outcome: string, note: string) =>
    req(`/api/triage/${triageId}/outbound-outcome`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ outcome, note }),
    }),
  approveGap: (token: string, gapId: string, answer: string) =>
    req(`/api/knowledge-gaps/${gapId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ answer }),
    }),
  previewReschedule: (token: string, slotId: string, reason: string) =>
    req<{
      job_id: string;
      source_slot_id: string;
      source_slot_label: string;
      preview_version: number;
      exact_confirmation_phrase: string;
      plan: Array<{
        booking_id: string;
        customer_name: string;
        seats: number;
        action: string;
        target_slot_label: string | null;
        reason: string;
        do_not_call: boolean;
      }>;
    }>('/api/reschedules/preview', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ slot_id: slotId, reason }),
    }),
  executeReschedule: (token: string, jobId: string, confirmation_text: string, preview_version: number) =>
    req<{
      job_id: string;
      status: string;
      results: Array<{ booking_id: string; customer_name: string; seats: number; outcome: string; target_slot_label?: string; reason?: string }>;
    }>(`/api/reschedules/${jobId}/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmation_text, preview_version }),
    }),
  stopReschedule: (token: string, jobId: string) =>
    req(`/api/reschedules/${jobId}/stop`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),
};
