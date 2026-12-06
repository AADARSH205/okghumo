import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.core.config import get_settings
from app.db.mongo import get_db
from app.models.schemas import ParticipantInput, SafetyDecision
from app.services.knowledge_base import VERIFIED_CATALOG


def _norm_flag(flag: str) -> str:
    return flag.strip().lower().replace(" ", "_").replace("-", "_")


class SafetyService:
    async def evaluate(
        self,
        *,
        operator_id: Optional[str],
        lead_id: Optional[str],
        activity_id: str,
        seats: int,
        ages: List[int] = None,
        weights: List[float] = None,
        participants: List[ParticipantInput] = None,
        medical_flags: List[str] = None,
        guardian_present: Optional[bool] = None,
        consent_given: Optional[bool] = None,
        require_complete_profile: bool = False,
        customer_name: str = "Guest",
        customer_phone: str = "",
        persist: bool = True,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        activity = await db.activities.find_one({"operator_id": op_id, "activity_id": activity_id})
        if not activity:
            norm_id = (activity_id or "").strip().upper()
            catalog_match = next(
                (
                    c
                    for c in VERIFIED_CATALOG
                    if c.activity_id.upper() == norm_id
                    or (norm_id and all(tok in c.name.upper() or tok in c.activity_id.upper() for tok in norm_id.replace("ACT_", "").split("_") if tok))
                ),
                None,
            )
            if catalog_match:
                activity = {
                    "activity_id": catalog_match.activity_id,
                    "name": catalog_match.name,
                    "min_age": catalog_match.min_age,
                    "max_age": catalog_match.max_age,
                    "min_weight_kg": catalog_match.min_weight_kg,
                    "max_weight_kg": catalog_match.max_weight_kg,
                    "guardian_required_below_age": 18,
                }
        if not activity:
            return {
                "decision": SafetyDecision.BLOCKED.value,
                "reason": "I couldn't find that specific activity in our verified safety catalog. Please pick one of our verified activities like 16km Rafting, 83m Bungee, or Zipline over Ganga.",
                "rule_triggered": "ACTIVITY_NOT_FOUND",
                "alternative_activity_id": None,
                "alternative_activity_name": None,
                "policy_version": "v1.0-concept",
            }

        all_ages = list(ages or [])
        all_weights = list(weights or [])
        guardian_flags: List[Optional[bool]] = []
        for p in participants or []:
            if p.age is not None:
                all_ages.append(p.age)
            if p.weight_kg is not None:
                all_weights.append(p.weight_kg)
            if p.guardian_present is not None:
                guardian_flags.append(p.guardian_present)

        norm_flags = [_norm_flag(f) for f in (medical_flags or []) if f and f.strip()]
        escalate_set = {_norm_flag(f) for f in activity.get("escalate_conditions", [])}
        blocked_set = {_norm_flag(f) for f in activity.get("blocked_conditions", [])}

        decision = SafetyDecision.ALLOWED
        reason = f"All provided safety checks passed for {activity['name']}."
        rule_triggered: Optional[str] = None

        # 1. Escalate conditions first (e.g., pregnancy always escalates to owner review)
        matched_escalate = [f for f in norm_flags if f in escalate_set or "pregnan" in f]
        if matched_escalate:
            decision = SafetyDecision.REVIEW
            flag_str = ", ".join(matched_escalate)
            rule_triggered = f"ESCALATE_CONDITION_{matched_escalate[0].upper()}"
            reason = (
                f"Safety policy requires owner review for '{flag_str}' before booking "
                f"{activity['name']}. We cannot approve this automatically."
            )
        else:
            # 2. Hard-blocked medical conditions
            matched_blocked = [f for f in norm_flags if f in blocked_set]
            if matched_blocked:
                decision = SafetyDecision.BLOCKED
                flag_str = ", ".join(matched_blocked)
                rule_triggered = f"BLOCKED_CONDITION_{matched_blocked[0].upper()}"
                reason = f"Safety policy blocks {activity['name']} due to medical condition: {flag_str}."

        # 3. Weight checks
        if decision == SafetyDecision.ALLOWED and all_weights:
            min_w = float(activity["min_weight_kg"])
            max_w = float(activity["max_weight_kg"])
            for w in all_weights:
                if w < min_w:
                    decision = SafetyDecision.BLOCKED
                    rule_triggered = "MIN_WEIGHT"
                    reason = (
                        f"Participant weight {w:.1f} kg is below the minimum {min_w:.1f} kg "
                        f"required for {activity['name']}."
                    )
                    break
                if w > max_w:
                    decision = SafetyDecision.BLOCKED
                    rule_triggered = "MAX_WEIGHT"
                    reason = (
                        f"Participant weight {w:.1f} kg exceeds the maximum {max_w:.1f} kg "
                        f"limit for {activity['name']}."
                    )
                    break

        # 4. Age & guardian checks
        if decision == SafetyDecision.ALLOWED and all_ages:
            min_age = int(activity["min_age"])
            max_age = int(activity["max_age"])
            guard_under = activity.get("guardian_required_under_age")
            has_guardian = guardian_present if guardian_present is not None else (
                any(guardian_flags) if guardian_flags else None
            )
            for a in all_ages:
                if a < min_age or a > max_age:
                    decision = SafetyDecision.BLOCKED
                    rule_triggered = "AGE_LIMIT"
                    reason = (
                        f"Participant age {a} is outside the allowed range ({min_age}-{max_age} years) "
                        f"for {activity['name']}."
                    )
                    break
                if guard_under and a < int(guard_under) and has_guardian is False:
                    decision = SafetyDecision.BLOCKED
                    rule_triggered = "GUARDIAN_REQUIRED"
                    reason = (
                        f"Participants under {guard_under} require an accompanying guardian "
                        f"for {activity['name']}."
                    )
                    break

        eligibility_status = "ELIGIBLE"
        if decision in (SafetyDecision.BLOCKED, SafetyDecision.REVIEW):
            eligibility_status = "LOCKED"
        elif require_complete_profile and (not all_weights or not all_ages or consent_given is False):
            eligibility_status = "PENDING"
            rule_triggered = "SAFETY_INFO_PENDING"
            reason = (
                f"Safety eligibility for {activity['name']} is pending participant age, weight, "
                "or safety consent verification. Missing details are never treated as approval."
            )

        alt_id = activity.get("alternative_activity_id")
        alt_name = None
        if alt_id:
            alt_doc = await db.activities.find_one({"operator_id": op_id, "activity_id": alt_id})
            if alt_doc:
                alt_name = alt_doc["name"]

        screening_id = f"SCR_{uuid.uuid4().hex[:10].upper()}"
        if persist and lead_id:
            await db.safety_screenings.insert_one({
                "operator_id": op_id,
                "screening_id": screening_id,
                "lead_id": lead_id,
                "activity_id": activity_id,
                "party_size": seats,
                "decision": decision.value,
                "reason": reason,
                "rule_triggered": rule_triggered,
                "participant_count": max(seats, len(all_ages), len(all_weights), 1),
                "has_medical_flag": len(norm_flags) > 0,
                "policy_version": activity.get("policy_version", "v1.0-concept"),
                "created_at": now,
            })

            if decision in (SafetyDecision.REVIEW, SafetyDecision.BLOCKED):
                triage_group = (
                    "NEEDS_OWNER_CALL" if decision == SafetyDecision.REVIEW else "SAFETY_BLOCKED"
                )
                triage_status = "OPEN" if decision == SafetyDecision.REVIEW else "RESOLVED"
                await db.triage_items.insert_one({
                    "operator_id": op_id,
                    "triage_id": f"TRG_{uuid.uuid4().hex[:10].upper()}",
                    "lead_id": lead_id,
                    "customer_name": customer_name,
                    "customer_phone": customer_phone,
                    "requested_activity": activity["name"],
                    "original_enquiry": f"Safety screening for {activity['name']} ({seats} seats)",
                    "ai_summary": reason,
                    "what_was_promised": (
                        f"Suggested alternative: {alt_name}." if alt_name else "Explained safety policy."
                    ),
                    "what_remains_unresolved": (
                        "Owner review required before any booking." if decision == SafetyDecision.REVIEW else "None"
                    ),
                    "why_human_needed": reason,
                    "group": triage_group,
                    "reason_code": rule_triggered or "SAFETY_CHECK",
                    "status": triage_status,
                    "assigned_to": None if decision == SafetyDecision.REVIEW else "system",
                    "estimated_value_inr": int(activity["price_per_person"]) * seats,
                    "revenue_recovered_inr": 0,
                    "hold_id": None,
                    "session_id": None,
                    "created_at": now,
                    "updated_at": now,
                })

        return {
            "screening_id": screening_id,
            "decision": decision.value,
            "eligibility_status": eligibility_status,
            "reason": reason,
            "rule_triggered": rule_triggered,
            "alternative_activity_id": alt_id,
            "alternative_activity_name": alt_name,
            "policy_version": activity.get("policy_version", "v1.0-concept"),
        }


safety_service = SafetyService()
