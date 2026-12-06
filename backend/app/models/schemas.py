import re
from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field, field_validator


class RiverStatus(str, Enum):
    OPEN = "OPEN"
    WARNING_HOLD = "WARNING_HOLD"
    MONSOON_CLOSED = "MONSOON_CLOSED"


class SlotStatus(str, Enum):
    OPEN = "OPEN"
    FULL = "FULL"
    CANCELLED_WEATHER = "CANCELLED_WEATHER"


class HoldStatus(str, Enum):
    ACTIVE = "ACTIVE"
    CONFIRMED = "CONFIRMED"
    EXPIRED = "EXPIRED"
    CANCELLED = "CANCELLED"


class BookingStatus(str, Enum):
    CONFIRMED = "CONFIRMED"
    RESCHEDULED = "RESCHEDULED"
    CANCELLED_WEATHER = "CANCELLED_WEATHER"
    REFUND_REQUESTED = "REFUND_REQUESTED"
    CANCELLED = "CANCELLED"


class SafetyDecision(str, Enum):
    ALLOWED = "ALLOWED"
    BLOCKED = "BLOCKED"
    REVIEW = "REVIEW"


class TriageGroup(str, Enum):
    NEEDS_OWNER_CALL = "NEEDS_OWNER_CALL"
    AUTO_HANDLED = "AUTO_HANDLED"
    SAFETY_BLOCKED = "SAFETY_BLOCKED"


class TriageStatus(str, Enum):
    OPEN = "OPEN"
    ASSIGNED = "ASSIGNED"
    RESOLVED = "RESOLVED"


class ClaimStatus(str, Enum):
    VERIFIED = "VERIFIED"
    UNSUPPORTED = "UNSUPPORTED"
    NEEDS_REVIEW = "NEEDS_REVIEW"


class RescheduleJobStatus(str, Enum):
    PREVIEWED = "PREVIEWED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    STOPPED = "STOPPED"


class OutboundOutcomeType(str, Enum):
    REACHED = "REACHED"
    NO_ANSWER = "NO_ANSWER"
    FOLLOW_UP_REQUIRED = "FOLLOW_UP_REQUIRED"


# --- 15 Core Domain Contracts ---

class Operator(BaseModel):
    operator_id: str
    name: str
    hub_city: str
    river_status: RiverStatus = RiverStatus.OPEN
    default_lang: str = "hinglish"
    is_concept_demo: bool = True
    created_at: datetime


class Activity(BaseModel):
    operator_id: str
    activity_id: str
    name: str
    price_per_person: int
    min_age: int
    max_age: int
    min_weight_kg: float
    max_weight_kg: float
    guardian_required_under_age: Optional[int] = None
    capacity_mode: str = "raft_based"  # raft_based | slot_fixed
    seats_per_raft: int = 6
    blocked_conditions: List[str] = Field(default_factory=list)
    escalate_conditions: List[str] = Field(default_factory=list)
    screening_questions: List[str] = Field(default_factory=list)
    alternative_activity_id: Optional[str] = None
    notes: str = ""
    policy_version: str = "v1.0-concept"
    effective_date: str = "2026-12-05"


class Slot(BaseModel):
    operator_id: str
    slot_id: str
    activity_id: str
    label: str
    day_label: str = "Saturday"
    starts_at: datetime
    rafts_assigned: int = 2
    seats_per_raft: int = 6
    capacity: int
    confirmed_seats: int
    held_seats: int
    available: int
    price_per_person: int
    status: SlotStatus = SlotStatus.OPEN
    version: int = 1


class CustomerLead(BaseModel):
    operator_id: str
    lead_id: str
    phone: str
    name: str
    preferred_lang: str = "hinglish"
    do_not_call: bool = False
    consent_voice_recorded: bool = False
    consent_recorded_at: Optional[datetime] = None
    rolling_profile: str = ""
    active_intent: Dict[str, Any] = Field(default_factory=dict)
    latest_summaries: List[str] = Field(default_factory=list)
    pending_followups: List[str] = Field(default_factory=list)
    is_synthetic: bool = True
    created_at: datetime
    updated_at: datetime


class Enquiry(BaseModel):
    operator_id: str
    enquiry_id: str
    lead_id: str
    activity_id: Optional[str] = None
    slot_id: Optional[str] = None
    party_size: Optional[int] = None
    status: str = "OPEN"
    promise_summary: str = ""
    estimated_value_inr: int = 0
    created_at: datetime
    updated_at: datetime


class Hold(BaseModel):
    operator_id: str
    hold_id: str
    lead_id: str
    slot_id: str
    activity_id: str
    call_id: str
    request_key: str
    seats: int
    total_price: int
    status: HoldStatus = HoldStatus.ACTIVE
    keep_hold: bool = False
    created_at: datetime
    expires_at: datetime
    updated_at: datetime


class Booking(BaseModel):
    operator_id: str
    booking_id: str
    hold_id: Optional[str] = None
    lead_id: str
    slot_id: str
    activity_id: str
    seats: int
    total_price: int
    status: BookingStatus = BookingStatus.CONFIRMED
    attributed_to_ai: bool = False
    created_at: datetime
    updated_at: datetime


class CustomerSession(BaseModel):
    operator_id: str
    session_id: str
    lead_id: str
    channel: str = "chat"  # chat | voice
    consent_voice_recorded: bool = False
    consent_lang: Optional[str] = None
    created_at: datetime
    last_active_at: datetime


class InteractionEvent(BaseModel):
    operator_id: str
    event_id: str
    session_id: str
    lead_id: str
    channel: str
    event_type: str  # customer_message | assistant_reply | availability_lookup | hold_created | booking_confirmed | safety_screening | owner_intervention | triage_update | simulated_outbound
    actor: str  # customer | assistant | backend | owner
    content: str
    metadata: Dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class TriageItem(BaseModel):
    operator_id: str
    triage_id: str
    lead_id: str
    customer_name: str
    customer_phone: str
    requested_activity: str
    original_enquiry: str
    ai_summary: str
    what_was_promised: str
    what_remains_unresolved: str
    why_human_needed: str
    group: TriageGroup
    reason_code: str
    status: TriageStatus = TriageStatus.OPEN
    assigned_to: Optional[str] = None
    estimated_value_inr: int = 0
    revenue_recovered_inr: int = 0
    hold_id: Optional[str] = None
    session_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class SafetyScreening(BaseModel):
    operator_id: str
    screening_id: str
    lead_id: str
    activity_id: str
    party_size: int
    decision: SafetyDecision
    reason: str
    rule_triggered: Optional[str] = None
    participant_count: int = 0
    has_medical_flag: bool = False
    policy_version: str = "v1.0-concept"
    created_at: datetime


class KnowledgeGap(BaseModel):
    operator_id: str
    gap_id: str
    question: str
    affected_enquiries: List[str] = Field(default_factory=list)
    occurrence_count: int = 1
    status: str = "PENDING"  # PENDING | APPROVED
    draft_answer: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class ApprovedFAQ(BaseModel):
    operator_id: str
    faq_id: str
    question: str
    answer: str
    keywords: List[str] = Field(default_factory=list)
    approver: str
    version: int = 1
    status: str = "APPROVED"
    approved_at: datetime


class ClaimEvidence(BaseModel):
    operator_id: str
    claim_id: str
    conversation_id: str
    lead_id: str
    claim_text: str
    claim_category: str  # availability | hold | booking_confirmation | price | safety
    claimed_status: Optional[str] = None
    claimed_seats: Optional[int] = None
    claimed_price: Optional[int] = None
    evidence_ref: str
    evidence_snapshot: Dict[str, Any] = Field(default_factory=dict)
    verification_status: ClaimStatus = ClaimStatus.NEEDS_REVIEW
    verification_reason: str = ""
    claim_timestamp: datetime


class OwnerAction(BaseModel):
    operator_id: str
    action_id: str
    owner_username: str
    action_type: str
    target_id: str
    note: str = ""
    is_simulated: bool = False
    metadata: Dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


# --- API Request / Response Contracts ---

class LoginRequest(BaseModel):
    username: str
    password: str
    operator_id: Optional[str] = None


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    owner_username: str
    operator_id: str


class ParticipantInput(BaseModel):
    age: Optional[int] = Field(default=None, ge=0, le=120)
    weight_kg: Optional[float] = Field(default=None, ge=1, le=300)
    guardian_present: Optional[bool] = None


class AvailabilityToolRequest(BaseModel):
    call_id: str = "sim_call"
    caller_phone: Optional[str] = None
    activity_id: Optional[str] = None
    activity: Optional[str] = None
    date: Optional[str] = None
    time_pref: Optional[str] = None
    party_size: int = Field(default=1, ge=1, le=50)
    operator_id: Optional[str] = None


class SafetyValidateRequest(BaseModel):
    operator_id: Optional[str] = None
    lead_id: Optional[str] = None
    activity_id: str
    seats: int = Field(default=1, ge=1, le=50)
    participants: List[ParticipantInput] = Field(default_factory=list)
    ages: List[int] = Field(default_factory=list)
    weights: List[float] = Field(default_factory=list)
    medical_flags: List[str] = Field(default_factory=list)
    guardian_present: Optional[bool] = None


class ValidateAndHoldRequest(BaseModel):
    call_id: str
    request_key: str
    phone: str
    name: str = "Guest"
    activity_id: str
    slot_id: str
    seats: int = Field(ge=1, le=50)
    ages: List[int] = Field(default_factory=list)
    weights: List[float] = Field(default_factory=list)
    participants: List[ParticipantInput] = Field(default_factory=list)
    medical_flags: List[str] = Field(default_factory=list)
    guardian_present: Optional[bool] = None
    screening_answers: Dict[str, Any] = Field(default_factory=dict)
    channel: str = "chat"
    keep_hold: bool = True
    operator_id: Optional[str] = None


class ModifyHoldRequest(BaseModel):
    call_id: str
    request_key: str
    hold_id: Optional[str] = None
    phone: Optional[str] = None
    slot_id: Optional[str] = None
    new_party_size: int = Field(ge=1, le=50)
    ages: List[int] = Field(default_factory=list)
    weights: List[float] = Field(default_factory=list)
    participants: List[ParticipantInput] = Field(default_factory=list)
    medical_flags: List[str] = Field(default_factory=list)
    guardian_present: Optional[bool] = None
    operator_id: Optional[str] = None


def _clean_optional_text(val: Optional[str], max_len: int) -> Optional[str]:
    if val is None:
        return None
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", val).strip()
    return cleaned[:max_len] if cleaned else None


class CreateConversationRequest(BaseModel):
    operator_id: Optional[str] = None
    phone: Optional[str] = Field(default=None, max_length=32)
    name: Optional[str] = Field(default=None, max_length=100)
    channel: str = Field(default="chat", max_length=32)

    @field_validator("phone", mode="before")
    @classmethod
    def _clean_phone(cls, v: Optional[str]) -> Optional[str]:
        return _clean_optional_text(v, 32)

    @field_validator("name", mode="before")
    @classmethod
    def _clean_name(cls, v: Optional[str]) -> Optional[str]:
        return _clean_optional_text(v, 100)


class ConversationMessageRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    request_key: Optional[str] = Field(default=None, max_length=120)

    @field_validator("text", mode="before")
    @classmethod
    def _clean_message_text(cls, v: Any) -> str:
        cleaned = ("" if v is None else str(v)).strip()
        if not cleaned:
            raise ValueError("Message text cannot be empty.")
        return cleaned


class ChatMessageRequest(BaseModel):
    operator_id: Optional[str] = None
    session_id: Optional[str] = None
    phone: str = "+919999900099"
    name: str = "Demo Guest"
    text: str = Field(min_length=1, max_length=2000)
    channel: str = "chat"
    request_key: Optional[str] = Field(default=None, max_length=120)

    @field_validator("text", mode="before")
    @classmethod
    def _clean_chat_text(cls, v: Any) -> str:
        cleaned = ("" if v is None else str(v)).strip()
        if not cleaned:
            raise ValueError("Message text cannot be empty.")
        return cleaned


class GetInfoRequest(BaseModel):
    operator_id: Optional[str] = None
    topic: str
    session_id: Optional[str] = None


class EscalateToolRequest(BaseModel):
    operator_id: Optional[str] = None
    call_id: str
    phone: Optional[str] = None
    reason: str
    summary: str


class LogUnansweredRequest(BaseModel):
    operator_id: Optional[str] = None
    question: str
    enquiry_id: Optional[str] = None


class TriageAssignRequest(BaseModel):
    assigned_to: str = Field(min_length=1, max_length=100)


class TriageResolveRequest(BaseModel):
    note: str = ""
    action: str = "MARK_RESOLVED"


class OutboundOutcomeRequest(BaseModel):
    outcome: OutboundOutcomeType
    note: str = ""


class ApproveKnowledgeGapRequest(BaseModel):
    answer: str = Field(min_length=2, max_length=2000)


class ReschedulePreviewRequest(BaseModel):
    operator_id: Optional[str] = None
    slot_id: str = "SLOT_RAFT_1500"
    reason: str = "WEATHER / HIGH WATER"


class RescheduleExecuteRequest(BaseModel):
    confirmation_text: str
    preview_version: int


class VoiceSessionRequest(BaseModel):
    operator_id: Optional[str] = None
    phone: Optional[str] = Field(default=None, max_length=32)
    name: Optional[str] = Field(default=None, max_length=100)
    consent_given: bool
    consent_lang: str = "hinglish"

    @field_validator("phone", mode="before")
    @classmethod
    def _clean_phone(cls, v: Optional[str]) -> Optional[str]:
        return _clean_optional_text(v, 32)

    @field_validator("name", mode="before")
    @classmethod
    def _clean_name(cls, v: Optional[str]) -> Optional[str]:
        return _clean_optional_text(v, 100)

    @field_validator("consent_lang", mode="before")
    @classmethod
    def _validate_consent_lang(cls, v: Any) -> str:
        norm = str(v or "hinglish").strip().lower()
        if norm not in ("hinglish", "english", "hindi"):
            raise ValueError("consent_lang must be 'hinglish', 'english', or 'hindi'.")
        return norm


class VapiVoiceSessionRequest(VoiceSessionRequest):
    @field_validator("consent_lang", mode="before")
    @classmethod
    def _validate_consent_lang(cls, v: Any) -> str:
        norm = str(v or "hinglish").strip().lower()
        if norm not in ("auto", "hinglish", "english", "hindi"):
            raise ValueError("consent_lang must be 'auto', 'hinglish', 'english', or 'hindi'.")
        return norm


class VoiceTTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    lang: str = "hinglish"
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    voice_id: Optional[str] = Field(default=None, max_length=120)

    @field_validator("text")
    @classmethod
    def _validate_text(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Text cannot be empty.")
        return cleaned

    @field_validator("lang", mode="before")
    @classmethod
    def _validate_lang(cls, v: Any) -> str:
        norm = str(v or "hinglish").strip().lower()
        if norm == "auto":
            return "hinglish"
        if norm not in ("hinglish", "english", "hindi"):
            raise ValueError("lang must be 'hinglish', 'english', or 'hindi'.")
        return norm


class VoiceWebhookRequest(BaseModel):
    event_id: str
    event_type: str  # call.started | call.turn | call.ended | call_started | call_ended
    call_id: str
    operator_id: Optional[str] = None
    caller_phone: Optional[str] = None
    transcript: Optional[str] = None
    utterance: Optional[str] = None
    consent_given: Optional[bool] = None
    sequence_num: int = 0
    timestamp: Optional[datetime] = None


class WhatsAppInboundRequest(BaseModel):
    message_id: Optional[str] = None
    from_phone: str = Field(min_length=4, max_length=32)
    profile_name: str = "WhatsApp Guest"
    text: str = Field(min_length=1, max_length=2000)
    operator_id: Optional[str] = None
    send_reply: bool = False


class WhatsAppOutboundRequest(BaseModel):
    lead_id: Optional[str] = None
    triage_id: Optional[str] = None
    to_phone: Optional[str] = None
    text: str = Field(min_length=1, max_length=2000)
    template_name: Optional[str] = None


class CalculatePriceRequest(BaseModel):
    operator_id: Optional[str] = None
    activity_id: str
    slot_id: Optional[str] = None
    seats: int = Field(default=1, ge=1, le=50)
    coupon_code: Optional[str] = None
    claimed_price_inr: Optional[int] = None


class ValidateBookingRequest(BaseModel):
    operator_id: Optional[str] = None
    activity_id: str
    slot_id: str
    seats: int = Field(default=1, ge=1, le=50)
    participants: List[ParticipantInput] = Field(default_factory=list)
    ages: List[int] = Field(default_factory=list)
    weights: List[float] = Field(default_factory=list)
    medical_flags: List[str] = Field(default_factory=list)
    guardian_present: Optional[bool] = None
    coupon_code: Optional[str] = None
    claimed_price_inr: Optional[int] = None


class ConfirmBookingToolRequest(BaseModel):
    hold_id: str
    operator_id: Optional[str] = None
    attributed_to_ai: bool = True
