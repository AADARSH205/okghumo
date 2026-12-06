export interface DepartureAvailability {
  slot_id: string;
  available: number;
  capacity: number;
  price_per_person: number;
  can_fit_party: boolean;
}

export interface HealthReady {
  status: string;
  backend: { status: string; mode: string };
  database: { status: string; replica_set: boolean };
  voice_livekit: {
    configured: boolean;
    mode: string;
    deepgram_configured?: boolean;
    cartesia_configured?: boolean;
    gemini_live_configured?: boolean;
    stt_available?: boolean;
    tts_available?: boolean;
    stt_provider?: string;
    tts_provider?: string;
    status: string;
  };
  whatsapp?: { configured: boolean; provider: string; mode: string; business_number: string };
  llm: { gemini_configured: boolean; groq_configured: boolean; fallback: string };
}

export type VoiceLang = 'auto' | 'hinglish' | 'english' | 'hindi';

export interface VoiceReadiness {
  mode: string;
  voice_provider?: string;
  livekit_configured: boolean;
  deepgram_configured?: boolean;
  cartesia_configured?: boolean;
  gemini_live_configured?: boolean;
  stt_available?: boolean;
  tts_available?: boolean;
  stt_provider?: string;
  tts_provider?: string;
  max_audio_bytes?: number;
  supported_audio_mime_types?: string[];
  supported_languages?: string[];
  app_mode?: string;
  consent_prompts: Record<string, string>;
  recorded_fallback_available: boolean;
}

export interface VoiceSttResponse {
  transcript: string;
  empty_speech: boolean;
  language: string;
  detected_language?: string;
  language_confidence?: number | null;
  code_switched?: boolean;
  tts_locale?: string;
  provider: string;
  duration_ms?: number | null;
  confidence?: number | null;
}

export interface MessageTurnResponse {
  session_id: string;
  lead_id: string;
  reply: string;
  spoken_reply?: string;
  tools_used: string[];
  action_result: Record<string, unknown>;
  claim_recorded: ClaimEvidence | null;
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

export interface GroupPassportParticipantPublic {
  slot_index: number;
  name: string;
  age: number | null;
  weight_kg: number | null;
  consent_given: boolean;
  passport_status: 'NOT_SUBMITTED' | 'SUBMITTED';
  eligibility_status: 'NOT_SUBMITTED' | 'PENDING_REVIEW' | 'CLEARED' | 'RESTRICTED';
  safety_reason: string;
  rule_version: string;
  check_in_status: 'NOT_CHECKED_IN' | 'CHECKED_IN';
}

export interface GroupPassportPublic {
  passport_token: string;
  booking_id: string;
  booking_status: string;
  activity_id: string;
  activity_name: string;
  batch_label: string;
  group_size: number;
  submitted_count: number;
  cleared_count: number;
  pending_review_count: number;
  restricted_count: number;
  privacy_notice: string;
  participants: GroupPassportParticipantPublic[];
  expires_at: string | null;
}

export interface RiverRosterItem {
  participant_id: string;
  booking_id: string;
  slot_id: string;
  batch_label: string;
  slot_index: number;
  name: string;
  age: number | null;
  weight_kg: number | null;
  medical_flags: string[];
  emergency_contact: string;
  consent_given: boolean;
  passport_status: string;
  eligibility_status: string;
  safety_reason: string;
  check_in_status: string;
  booking_owner_name: string;
  booking_owner_phone: string;
}

export interface PromiseBoardResponse {
  summary: {
    promises_created: number;
    promises_completed: number;
    pending_callbacks: number;
    group_size_holds: number;
    unresolved_safety_questions: number;
    estimated_revenue_at_risk_inr: number;
  };
  revenue: {
    total_revenue_at_risk_inr: number;
    pending_booking_value_inr: number;
    cancelled_awaiting_resolution_inr: number;
    recovery_value_inr: number;
    unconfirmed_hold_value_inr: number;
    confirmed_revenue_inr: number;
  };
  pending_callbacks: Array<{
    id: string;
    source: string;
    lead_id: string;
    customer_name: string;
    phone: string;
    activity: string;
    booking_id: string | null;
    reason: string;
    deadline: string | null;
    promise_owner: string;
    status: string;
    priority: string;
  }>;
  group_size_holds: Array<{
    hold_id: string;
    lead_id: string;
    customer_name: string;
    phone: string;
    current_group_size: number;
    requested_group_size: number;
    activity: string;
    slot_id: string;
    batch_label: string;
    available_seats: number;
    expires_at: string | null;
    estimated_revenue_inr: number;
    is_confirmed_booking: boolean;
  }>;
  safety_alarms: Array<{
    screening_id: string;
    lead_id: string;
    customer_name: string;
    phone: string;
    activity: string;
    booking_id: string | null;
    issue_category: string;
    missing_info: string;
    severity: string;
    verification_status: string;
    reason: string;
  }>;
  promises: Array<{
    promise_id: string;
    lead_id: string;
    customer_name: string;
    customer_phone: string;
    activity_name: string;
    category: string;
    promise_text: string;
    priority: string;
    promise_owner: string;
    status: string;
    deadline_at: string | null;
  }>;
  knowledge_gaps: Array<{
    gap_id: string;
    question: string;
    status: string;
    occurrence_count: number;
    draft_answer?: string | null;
    category?: string;
    activity_scope?: string;
    priority?: string;
    uncertainty_reason?: string;
  }>;
  verified_rules: Array<{
    rule_id: string;
    title: string;
    content: string;
    category: string;
    activity_scope: string;
    status: string;
    version: number;
    approved_by?: string;
    approved_at?: string;
  }>;
  generated_at: string;
}

export interface TripPassSafety {
  eligibility_status: 'ELIGIBLE' | 'PENDING' | 'LOCKED';
  decision: string;
  reason: string;
  rule_version: string;
  rule_triggered?: string | null;
}

export interface TripPassAlternativeSlot {
  slot_id: string;
  label: string;
  starts_at: string | null;
  available: number;
  capacity: number;
  price_per_person: number;
  fits_group: boolean;
}

export interface TripPassPublic {
  pass_token: string;
  booking_id: string;
  customer_name: string;
  masked_phone: string;
  activity_id: string;
  activity_name: string;
  booking_date: string | null;
  batch_time: string;
  slot_id: string;
  seats: number;
  total_price_inr: number;
  booking_status: string;
  payment_status: string;
  safety: TripPassSafety;
  batch_cancelled: boolean;
  cancellation_reason: string | null;
  original_batch_time: string | null;
  rescue_status: string | null;
  recommended_alternative: TripPassAlternativeSlot | null;
  alternative_batches: TripPassAlternativeSlot[];
  can_rebook: boolean;
  operator_name: string;
  operator_whatsapp: string;
  expires_at: string | null;
}

export interface RescueCaseItem {
  rescue_id: string;
  source_slot_id: string;
  source_slot_label: string;
  booking_id: string;
  lead_id: string;
  customer_name: string;
  customer_phone: string;
  masked_phone: string;
  do_not_call: boolean;
  pass_token: string;
  seats: number;
  revenue_inr: number;
  seats_recovered: number;
  cancellation_reason: string;
  status: string;
  whatsapp_status: string;
  whatsapp_error?: string | null;
  rebooked_slot_id?: string | null;
  rebooked_slot_label?: string | null;
  updated_at?: string;
}

export interface RescueLedgerResponse {
  metrics: {
    total_affected_bookings: number;
    rebooked_count: number;
    callback_requested_count: number;
    no_response_count: number;
    delivery_failed_count: number;
    revenue_at_risk_inr: number;
    seats_recovered: number;
    pending_cases_count: number;
  };
  cases: RescueCaseItem[];
}

export interface SupportMessageItem {
  id: string;
  chat_id?: string;
  content: string;
  sender_type: 'user' | 'assistant' | 'admin';
  tools_used?: string[];
  hold_info?: Record<string, unknown> | null;
  client_msg_id?: string | null;
  reply_to_client_msg_id?: string | null;
  read_at: string | null;
  created_at: string;
}

export interface SupportChatState {
  id: string;
  chat_token?: string;
  lead_id: string;
  session_id: string;
  customer_name: string;
  customer_phone: string;
  ai_autopilot: boolean;
  archived: boolean;
  messages: SupportMessageItem[];
}

export interface AdminSupportChatListItem {
  id: string;
  lead_id: string;
  customer_name: string;
  customer_phone: string;
  user_email: string;
  ai_autopilot: boolean;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_message_sender: 'user' | 'assistant' | 'admin' | null;
  message_count: number;
  unread: boolean;
  archived: boolean;
}

export interface ConversionFunnel {
  captured_leads: number;
  total_enquiries_tracked: number;
  holds_created: number;
  converted_bookings: number;
  conversion_rate_pct: number;
}

export interface DashboardBookingItem {
  booking_id: string;
  hold_id?: string | null;
  lead_id: string;
  slot_id: string;
  slot_label?: string;
  day_label?: string;
  activity_id: string;
  seats: number;
  total_price: number;
  status: string;
  attributed_to_ai?: boolean;
  customer_name?: string;
  customer_phone?: string;
  do_not_call?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DashboardActivityEvent {
  id: string;
  kind: 'interaction' | 'owner_action';
  channel: string;
  event_type: string;
  actor: string;
  lead_id?: string | null;
  customer_name: string;
  summary: string;
  target_id?: string | null;
  created_at?: string;
}

export interface CustomersSummary {
  total_customers: number;
  repeat_customers: number;
  new_customers: number;
  total_confirmed_revenue_inr: number;
  ai_attributed_bookings: number;
  ai_attributed_revenue_inr: number;
  cancelled_bookings_count: number;
  customers: Array<{
    lead_id: string;
    name: string;
    phone: string;
    preferred_lang: string;
    do_not_call: boolean;
    bookings_count: number;
    total_spend_inr: number;
    updated_at?: string;
  }>;
}

export interface ChannelsOverview {
  voice: {
    mode?: string;
    provider?: string;
    livekit_configured?: boolean;
    gemini_live_configured?: boolean;
    recent_sessions?: Array<Record<string, unknown>>;
    recent_calls?: Array<Record<string, unknown>>;
  };
  whatsapp: {
    mode?: string;
    provider?: string;
    configured?: boolean;
    business_number?: string;
    recent_messages?: Array<Record<string, unknown>>;
  };
}

export interface AnalyticsSummaryResponse {
  timezone: string;
  period: {
    preset: string;
    start_date: string;
    end_date: string;
    granularity: 'daily' | 'weekly' | 'monthly';
  };
  last_updated: string;
  revenue_summary: {
    confirmed_booking_value_inr: number;
    previous_period_value_inr: number;
    change_pct: number | null;
    bookings_count: number;
    avg_booking_value_inr: number;
    recorded_direct_costs_inr: number;
    unallocated_overhead_inr?: number;
    cost_coverage_pct: number;
    raw_holds_count?: number;
  };
  revenue_trend: Array<{
    period: string;
    confirmed_booking_value_inr: number;
    bookings_count: number;
    passengers: number;
    booking_ids: string[];
  }>;
  activity_performance: Array<{
    activity_id: string;
    activity_name: string;
    confirmed_booking_value_inr: number;
    bookings_count: number;
    passengers: number;
    avg_booking_value_inr: number;
    direct_costs_inr: number | null;
    contribution_profit_inr: number | null;
    contribution_margin_pct: number | null;
    has_cost_data: boolean;
    cost_records_count: number;
    cost_status?: 'complete' | 'incomplete';
    missing_cost_categories?: string[];
  }>;
  available_activities?: Array<{
    activity_id: string;
    activity_name: string;
  }>;
  occupancy_scope?: string;
  trip_occupancy: Array<{
    slot_id: string;
    label: string;
    activity_id: string;
    capacity: number;
    confirmed_seats: number;
    held_seats: number;
    available_seats: number;
    occupancy_pct: number;
    status: string;
    demand_band: 'high' | 'moderate' | 'low' | 'cancelled';
  }>;
  conversion_funnel: Array<{
    stage: string;
    count: number;
    conversion_from_prev_pct: number;
  }>;
  channel_performance: Array<{
    channel: string;
    enquiries_count: number;
    bookings_count: number;
    confirmed_booking_value_inr: number;
    avg_booking_value_inr: number;
    conversion_rate_pct: number;
  }>;
  customer_retention: {
    total_customers: number;
    new_customers: number;
    returning_customers: number;
    repeat_booking_rate_pct: number;
    avg_booking_value_inr: number;
  };
  rescue_recovery: {
    cancelled_booking_value_inr: number;
    revenue_at_risk_inr: number;
    recovered_booking_value_inr: number;
    pending_rescue_cases: number;
    rebooked_count: number;
    failed_notifications_count: number;
  };
  insights: Array<{
    id: string;
    category: string;
    detected: string;
    evidence: string;
    why_it_matters: string;
    action: string;
    target_tab: string;
  }>;
  scorecard: Array<{
    label: string;
    value: string;
    target_tab: string;
  }>;
}

export interface ExpenseItem {
  expense_id: string;
  category: string;
  amount_inr: number;
  activity_id?: string | null;
  slot_id?: string | null;
  expense_date: string;
  description: string;
  cost_type: 'fixed' | 'variable';
  per_passenger: boolean;
  created_by?: string;
  created_at?: string;
}

export interface LiveOperatorManifest {
  generated_at: string;
  operator: {
    operator_id: string;
    name: string;
    hub_city: string;
    river_status: string;
    river_rise_workflow_time: string;
  };
  activities: Array<Record<string, unknown>>;
  slots: Array<{
    slot_id: string;
    activity_id: string;
    activity_name: string;
    label: string;
    day_label: string;
    starts_at: string;
    status: string;
    availability_status: 'OPEN' | 'FULL' | 'BLOCKED' | 'CLOSED';
    price_per_person: number;
    capacity: number;
    confirmed_seats: number;
    held_seats: number;
    available_seats: number;
    seat_allocation_pct: number;
    confirmed_bookings: Array<Record<string, unknown>>;
    pending_reservations: Array<Record<string, unknown>>;
    check_ins: {
      checked_in_count: number;
      pending_check_in_count: number;
      restricted_count: number;
      participants: Array<Record<string, unknown>>;
    };
  }>;
  summary: {
    total_capacity: number;
    total_confirmed_seats: number;
    total_held_seats: number;
    total_available_seats: number;
    confirmed_bookings_count: number;
    active_soft_locks_count: number;
    total_checked_in_participants: number;
    total_pending_check_in_participants: number;
  };
}

export interface DataProvenance {
  data_source: string;
  data_classification: string;
  is_synthetic: boolean;
  dataset_version: string;
  research_classification: string;
  note?: string;
}

export interface DashboardState {
  operator: { operator_id: string; name: string; hub_city: string; river_status: string };
  demo_mode?: boolean;
  data_provenance?: DataProvenance;
  live_manifest?: LiveOperatorManifest;
  metrics: {
    total_enquiries: number;
    needs_owner_call: number;
    auto_handled: number;
    safety_blocked: number;
    active_holds: number;
    confirmed_bookings: number;
    seats_filled_pct: number;
  };
  conversion_funnel?: ConversionFunnel;
  customers_summary?: CustomersSummary;
  channels_overview?: ChannelsOverview;
  live_activity_feed?: DashboardActivityEvent[];
  all_bookings?: DashboardBookingItem[];
  bookings?: DashboardBookingItem[];
  active_holds?: Array<Record<string, unknown>>;
  recent_owner_actions?: Array<Record<string, unknown>>;
  slots: SlotItem[];
  triage_items: TriageItem[];
  knowledge_gaps: KnowledgeGap[];
  approved_faqs: ApprovedFAQ[];
  claim_evidence: ClaimEvidence[];
}

export class ApiError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const rawApiBase = (import.meta.env.VITE_API_URL || '').trim().replace(/\/$/, '');
export const API_BASE =
  rawApiBase && !/^https?:\/\//i.test(rawApiBase) && !rawApiBase.startsWith('/')
    ? `https://${rawApiBase}`
    : rawApiBase;

async function req<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (res.status === 204) {
    return {} as T;
  }
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new ApiError(`Unexpected response type (${res.status})`, res.status);
  }
  const data = await res.json().catch(() => {
    throw new ApiError(`Invalid JSON response (${res.status})`, res.status);
  });
  if (!res.ok) {
    throw new ApiError(data.detail || data.message || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  health: () => req<HealthReady>('/api/health/ready', { signal: AbortSignal.timeout(8000) }),
  dashboardManifest: (token: string, slotId?: string) =>
    req<LiveOperatorManifest>(
      `/api/dashboard/manifest${slotId ? `?slot_id=${encodeURIComponent(slotId)}` : ''}`,
      { headers: { Authorization: `Bearer ${token}` } },
    ),
  departures: (signal: AbortSignal) =>
    req<{ slots: DepartureAvailability[] }>('/api/departures', { signal }),
  voiceReadiness: () => req<VoiceReadiness>('/api/voice/readiness'),
  transcribeVoiceAudio: async (
    audioBlob: Blob,
    lang: VoiceLang = 'hinglish',
    sessionId?: string | null,
    sessionToken?: string | null,
    signal?: AbortSignal,
  ): Promise<VoiceSttResponse> => {
    const form = new FormData();
    const ext = audioBlob.type.includes('ogg')
      ? 'ogg'
      : audioBlob.type.includes('mp4')
      ? 'm4a'
      : audioBlob.type.includes('wav')
      ? 'wav'
      : 'webm';
    form.append('audio', audioBlob, `voice.${ext}`);
    form.append('lang', lang);
    if (sessionId && sessionToken && sessionToken !== 'local_concierge') {
      form.append('session_id', sessionId);
    }
    const headers: Record<string, string> = {};
    if (sessionId && sessionToken && sessionToken !== 'local_concierge') {
      headers['X-Session-Token'] = sessionToken;
    }
    const res = await fetch(`${API_BASE}/api/voice/stt`, {
      method: 'POST',
      headers,
      body: form,
      signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(
        (data as { detail?: string; message?: string }).detail ||
          (data as { detail?: string; message?: string }).message ||
          `STT failed (${res.status})`,
        res.status,
      );
    }
    return data as VoiceSttResponse;
  },
  synthesizeVoiceTts: async (
    text: string,
    lang: VoiceLang = 'hinglish',
    speed = 1.0,
    signal?: AbortSignal,
  ): Promise<{ audioBlob: Blob; provider: string | null }> => {
    const res = await fetch(`${API_BASE}/api/voice/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lang, speed }),
      signal,
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new ApiError(
        (errData as { detail?: string; message?: string }).detail ||
          (errData as { detail?: string; message?: string }).message ||
          `TTS failed (${res.status})`,
        res.status,
      );
    }
    const audioBlob = await res.blob();
    return {
      audioBlob,
      provider: res.headers.get('X-TTS-Provider'),
    };
  },
  createLivekitToken: (
    body: { phone?: string; name?: string; consent_given: boolean; consent_lang: string },
    signal?: AbortSignal,
  ) =>
    req<{
      session_id: string;
      session_token: string;
      lead_id: string;
      voice_provider: string;
      livekit_url: string;
      room_name: string;
      participant_identity: string;
      participant_token: string;
      voice_mode: string;
    }>('/api/voice/livekit/token', {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    }),
  whatsappReadiness: () =>
    req<{
      mode: string;
      provider: string;
      configured: boolean;
      business_number: string;
      wa_me_base: string;
      dnc_safe_channel: boolean;
    }>('/api/whatsapp/readiness'),
  whatsappInbound: (
    body: { from_phone: string; profile_name: string; text: string; message_id?: string },
    signal?: AbortSignal,
  ) =>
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
      spoken_reply?: string;
      tools_used: string[];
      action_result: Record<string, unknown>;
      claim_recorded: ClaimEvidence | null;
    }>('/api/whatsapp/inbound', {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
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
  startVoiceSession: (
    body: { phone: string; name: string; consent_given: boolean; consent_lang: string },
    signal?: AbortSignal,
  ) =>
    req<{ session_id: string; session_token: string; lead_id: string; voice_mode: string }>('/api/voice/session', {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    }),
  createConversation: (
    body: { phone: string; name: string; channel?: string },
    signal?: AbortSignal,
  ) =>
    req<{ session_id: string; session_token: string; lead_id: string; customer_name: string }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    }),
  sendMessage: (
    sessionId: string,
    token: string,
    text: string,
    requestKey?: string,
    signal?: AbortSignal,
  ) =>
    req<MessageTurnResponse>(`/api/conversations/${sessionId}/messages`, {
      method: 'POST',
      headers: { 'X-Session-Token': token },
      body: JSON.stringify({ text, ...(requestKey ? { request_key: requestKey } : {}) }),
      signal,
    }),
  streamMessage: async (
    sessionId: string,
    token: string,
    text: string,
    onChunk: (partialReply: string) => void,
    requestKey?: string,
    signal?: AbortSignal,
  ): Promise<MessageTurnResponse> => {
    const res = await fetch(`${API_BASE}/api/conversations/${sessionId}/messages/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-Token': token,
      },
      body: JSON.stringify({ text, ...(requestKey ? { request_key: requestKey } : {}) }),
      signal,
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new ApiError(errData.detail || errData.message || `Stream failed (${res.status})`, res.status);
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !res.body) {
      return api.sendMessage(sessionId, token, text, requestKey, signal);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let assembled = '';
    type StreamMeta = {
      session_id?: string;
      lead_id?: string;
      reply?: string;
      spoken_reply?: string;
      tools_used?: string[];
      action_result?: Record<string, unknown>;
      claim_recorded?: ClaimEvidence | null;
    };
    let finalMeta: StreamMeta = {};

    const processLines = (lines: string[]) => {
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payloadText = line.slice(5).trim();
        if (!payloadText) continue;
        let evt: {
          type?: string;
          text?: string;
          status?: number;
          detail?: string;
          message?: string;
          result?: StreamMeta;
        } & StreamMeta;
        try {
          evt = JSON.parse(payloadText) as typeof evt;
        } catch {
          // Ignore malformed SSE frame
          continue;
        }
        if (evt.type === 'error') {
          throw new ApiError(evt.detail || evt.message || 'Stream error', evt.status ?? 500);
        }
        if (evt.type === 'chunk' && evt.text) {
          assembled += evt.text;
          onChunk(assembled);
        } else if (evt.type === 'done') {
          finalMeta = evt.result ?? evt;
        }
      }
    };

    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new DOMException('Aborted', 'AbortError');
        }
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        processLines(lines);
      }
    } catch (err) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => {});
      }
      throw err;
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      processLines(buffer.split('\n'));
    }

    const finalReply = assembled.trim() || (finalMeta.reply || '').trim();
    if (!finalReply) {
      throw new ApiError('Empty streamed reply', 502);
    }

    return {
      session_id: finalMeta.session_id || sessionId,
      lead_id: finalMeta.lead_id || '',
      reply: finalReply,
      spoken_reply: finalMeta.spoken_reply,
      tools_used: finalMeta.tools_used || [],
      action_result: finalMeta.action_result || {},
      claim_recorded: finalMeta.claim_recorded ?? null,
    };
  },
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
  initSupportChat: (body: {
    chat_id?: string | null;
    chat_token?: string | null;
    customer_name?: string;
    customer_phone?: string;
  }) =>
    req<SupportChatState>('/api/support_chat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  sendSupportChatMessage: (
    chatId: string,
    chatToken: string,
    content: string,
    clientMsgId?: string,
    signal?: AbortSignal,
  ) =>
    req<{
      user_message: SupportMessageItem;
      assistant_message: SupportMessageItem | null;
      deduplicated: boolean;
    }>(`/api/support_chat/${chatId}/messages`, {
      method: 'POST',
      headers: { 'X-Chat-Token': chatToken },
      body: JSON.stringify({ content, client_msg_id: clientMsgId }),
      signal,
    }),
  markSupportChatRead: (chatId: string, chatToken: string) =>
    req<{ chat_id: string; marked_read: number }>(`/api/support_chat/${chatId}/mark_read`, {
      method: 'PATCH',
      headers: { 'X-Chat-Token': chatToken },
    }),
  adminListChats: (token: string, archived = false) =>
    req<{ chats: AdminSupportChatListItem[] }>(`/api/admin/chats?archived=${archived}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  adminGetChat: (token: string, chatId: string) =>
    req<SupportChatState>(`/api/admin/chats/${chatId}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  adminReplyChat: (token: string, chatId: string, content: string, pauseAi = false) =>
    req<{ message: SupportMessageItem }>(`/api/admin/chats/${chatId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ content, pause_ai: pauseAi }),
    }),
  adminArchiveChat: (token: string, chatId: string, archive: boolean) =>
    req<{ id: string; archived: boolean }>(
      `/api/admin/chats/${chatId}/${archive ? 'archive' : 'unarchive'}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }
    ),
  adminToggleAutopilot: (token: string, chatId: string, ai_autopilot: boolean) =>
    req<{ id: string; ai_autopilot: boolean }>(`/api/admin/chats/${chatId}/autopilot`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ai_autopilot }),
    }),
  getDemoTripPass: () => req<TripPassPublic>('/api/trip-pass/demo/latest'),
  getTripPass: (passToken: string) => req<TripPassPublic>(`/api/trip-pass/${encodeURIComponent(passToken)}`),
  rebookTripPass: (passToken: string, targetSlotId: string, seats?: number) =>
    req<TripPassPublic>(`/api/trip-pass/${encodeURIComponent(passToken)}/rebook`, {
      method: 'POST',
      body: JSON.stringify({ target_slot_id: targetSlotId, seats }),
    }),
  requestTripPassCallback: (passToken: string, note?: string) =>
    req<{ status: string; already_requested: boolean; trip_pass: TripPassPublic }>(
      `/api/trip-pass/${encodeURIComponent(passToken)}/callback`,
      {
        method: 'POST',
        body: JSON.stringify({ note }),
      }
    ),
  updateTripPassPartySize: (passToken: string, seats: number) =>
    req<TripPassPublic>(`/api/trip-pass/${encodeURIComponent(passToken)}/party-size`, {
      method: 'POST',
      body: JSON.stringify({ seats }),
    }),
  getRescueLedger: (token: string, slotId?: string) =>
    req<RescueLedgerResponse>(`/api/rescue/ledger${slotId ? `?slot_id=${encodeURIComponent(slotId)}` : ''}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  cancelBatchRescue: (token: string, slotId: string, reason?: string) =>
    req<RescueLedgerResponse & { slot_id: string; status: string; already_cancelled?: boolean }>(
      '/api/rescue/cancel-batch',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ slot_id: slotId, reason }),
      }
    ),
  resendRescueWhatsapp: (token: string, rescueId: string) =>
    req<{ rescue_id: string; whatsapp_status: string; status: string }>(
      `/api/rescue/cases/${encodeURIComponent(rescueId)}/resend`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
    ),
  manualRebookRescue: (token: string, rescueId: string, targetSlotId: string) =>
    req<TripPassPublic>(`/api/rescue/cases/${encodeURIComponent(rescueId)}/manual-rebook`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ target_slot_id: targetSlotId }),
    }),
  completeRescueCallback: (token: string, rescueId: string) =>
    req<{ rescue_id: string; status: string }>(
      `/api/rescue/cases/${encodeURIComponent(rescueId)}/complete-callback`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
    ),
  callRescueCustomer: (token: string, rescueId: string) =>
    req<{ rescue_id: string; called: boolean; phone: string }>(
      `/api/rescue/cases/${encodeURIComponent(rescueId)}/call`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
    ),
  getPromiseBoard: (token: string, filter = 'all') =>
    req<PromiseBoardResponse>(`/api/promises/board?filter=${encodeURIComponent(filter)}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  completePromise: (token: string, promiseId: string) =>
    req<{ promise_id: string; status: string }>(`/api/promises/${encodeURIComponent(promiseId)}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),
  confirmHold: (token: string, holdId: string) =>
    req<{ hold_id: string; status: string; booking_id: string }>(`/api/holds/${encodeURIComponent(holdId)}/confirm`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),
  releaseHold: (token: string, holdId: string) =>
    req<{ hold_id: string; status: string }>(`/api/holds/${encodeURIComponent(holdId)}/release`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),
  handleSafetyAlarm: (token: string, screeningId: string, action: 'REVIEW' | 'RESOLVE' | 'ESCALATE', note = '') =>
    req<{ screening_id: string; verification_status: string }>(
      `/api/safety-alarms/${encodeURIComponent(screeningId)}/action`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, note }),
      }
    ),
  teachRule: (
    token: string,
    body: {
      gap_id?: string;
      rule_id?: string;
      title: string;
      content: string;
      category?: string;
      activity_scope?: string;
      action?: 'APPROVE' | 'REJECT' | 'EXPERT_REVIEW';
      overwrite_conflict?: boolean;
    }
  ) =>
    req<{ rule_id?: string; version?: number; status: string }>('/api/rules/teach', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
  getDemoGroupPassport: () => req<GroupPassportPublic>('/api/group-passport/demo/latest'),
  getGroupPassport: (passportToken: string) =>
    req<GroupPassportPublic>(`/api/group-passport/${encodeURIComponent(passportToken)}`),
  submitPassportParticipant: (
    passportToken: string,
    slotIndex: number,
    body: {
      name: string;
      age: number | null;
      weight_kg: number | null;
      medical_flags: string[];
      emergency_contact: string;
      consent_given: boolean;
    }
  ) =>
    req<GroupPassportPublic>(
      `/api/group-passport/${encodeURIComponent(passportToken)}/participants/${slotIndex}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  getRiverRoster: (token: string, slotId?: string) =>
    req<{ total: number; participants: RiverRosterItem[] }>(
      `/api/roster${slotId ? `?slot_id=${encodeURIComponent(slotId)}` : ''}`,
      { headers: { Authorization: `Bearer ${token}` } }
    ),
  checkInParticipant: (token: string, participantId: string) =>
    req<{ participant_id: string; check_in_status: string }>(
      `/api/roster/${encodeURIComponent(participantId)}/check-in`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
    ),
  clearRosterReview: (token: string, participantId: string, note = '') =>
    req<{ participant_id: string; eligibility_status: string }>(
      `/api/roster/${encodeURIComponent(participantId)}/clear-review`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ note }),
      }
    ),
  analyticsSummary: (
    token: string,
    params: {
      preset: string;
      start_date?: string;
      end_date?: string;
      granularity?: 'daily' | 'weekly' | 'monthly';
      activity_id?: string;
      channel?: string;
    }
  ) => {
    const qs = new URLSearchParams();
    qs.set('preset', params.preset);
    if (params.start_date) qs.set('start_date', params.start_date);
    if (params.end_date) qs.set('end_date', params.end_date);
    if (params.granularity) qs.set('granularity', params.granularity);
    if (params.activity_id) qs.set('activity_id', params.activity_id);
    if (params.channel) qs.set('channel', params.channel);
    return req<AnalyticsSummaryResponse>(`/api/analytics/summary?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  },
  listExpenses: (token: string) =>
    req<{ expenses: ExpenseItem[]; categories: string[] }>('/api/analytics/expenses', {
      headers: { Authorization: `Bearer ${token}` },
    }),
  createExpense: (
    token: string,
    body: {
      category: string;
      amount_inr: number;
      activity_id?: string | null;
      slot_id?: string | null;
      expense_date: string;
      description: string;
      cost_type: 'fixed' | 'variable';
      per_passenger: boolean;
    }
  ) =>
    req<ExpenseItem>('/api/analytics/expenses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
  deleteExpense: (token: string, expenseId: string) =>
    req<{ status: string; expense_id: string }>(`/api/analytics/expenses/${encodeURIComponent(expenseId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }),
};
