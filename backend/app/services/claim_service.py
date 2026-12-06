import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.core.config import get_settings
from app.db.mongo import get_db
from app.models.schemas import ClaimStatus


class ClaimService:
    async def record_claim(
        self,
        *,
        operator_id: Optional[str] = None,
        conversation_id: str,
        lead_id: str,
        claim_text: str,
        claim_category: str,
        claimed_status: Optional[str],
        claimed_seats: Optional[int],
        claimed_price: Optional[int],
        evidence_ref: str,
        evidence_snapshot: Dict[str, Any],
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        now = datetime.now(timezone.utc)

        verification_status, verification_reason = self._evaluate_against_snapshot(
            claim_text=claim_text,
            claim_category=claim_category,
            claimed_status=claimed_status,
            claimed_seats=claimed_seats,
            evidence_snapshot=evidence_snapshot,
        )

        claim_id = f"CLM_{uuid.uuid4().hex[:10].upper()}"
        doc = {
            "operator_id": op_id,
            "claim_id": claim_id,
            "conversation_id": conversation_id,
            "lead_id": lead_id,
            "claim_text": claim_text,
            "claim_category": claim_category,
            "claimed_status": claimed_status,
            "claimed_seats": claimed_seats,
            "claimed_price": claimed_price,
            "evidence_ref": evidence_ref,
            "evidence_snapshot": evidence_snapshot,
            "verification_status": verification_status.value,
            "verification_reason": verification_reason,
            "claim_timestamp": now,
        }
        await db.claim_evidence.insert_one(doc)
        doc.pop("_id", None)
        doc["claim_timestamp"] = now.isoformat()
        return doc

    def _evaluate_against_snapshot(
        self,
        *,
        claim_text: str,
        claim_category: str,
        claimed_status: Optional[str],
        claimed_seats: Optional[int],
        evidence_snapshot: Dict[str, Any],
    ) -> tuple[ClaimStatus, str]:
        """Verify claim strictly against the immutable evidence snapshot at claim time."""
        text_l = claim_text.lower()
        is_confirmed_snap = bool(evidence_snapshot.get("is_confirmed_booking", False))
        snap_status = str(evidence_snapshot.get("status_at_claim", "")).upper()
        snap_seats = evidence_snapshot.get("seats")

        # Flag overclaims: saying "booking is confirmed" or "you are booked" when only a hold exists
        claims_confirmed = (
            claim_category == "booking_confirmation"
            or (claimed_status and claimed_status.upper() == "CONFIRMED")
            or ("booking is confirmed" in text_l)
            or ("you are booked" in text_l)
        )
        if claims_confirmed and not is_confirmed_snap:
            return (
                ClaimStatus.UNSUPPORTED,
                f"Assistant claimed booking confirmation, but snapshot status was '{snap_status}' (not a confirmed booking).",
            )

        if claimed_seats is not None and snap_seats is not None and int(claimed_seats) != int(snap_seats):
            return (
                ClaimStatus.UNSUPPORTED,
                f"Assistant claimed {claimed_seats} seats, but snapshot recorded {snap_seats} seats.",
            )

        if snap_status in ("ACTIVE", "CONFIRMED", "OPEN", "BLOCKED", "REVIEW"):
            return (
                ClaimStatus.VERIFIED,
                f"Claim matches immutable snapshot ({evidence_snapshot.get('entity', 'record')}={snap_status}).",
            )

        return (
            ClaimStatus.NEEDS_REVIEW,
            "Insufficient snapshot metadata; requires manual review.",
        )

    async def verify_all_claims(self, operator_id: Optional[str] = None) -> List[Dict[str, Any]]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id
        docs = (
            await db.claim_evidence.find({"operator_id": op_id}, {"_id": 0})
            .sort("claim_timestamp", -1)
            .limit(50)
            .to_list(length=50)
        )
        results = []
        seen_keys = set()
        for d in docs:
            status_val, reason = self._evaluate_against_snapshot(
                claim_text=d["claim_text"],
                claim_category=d["claim_category"],
                claimed_status=d.get("claimed_status"),
                claimed_seats=d.get("claimed_seats"),
                evidence_snapshot=d.get("evidence_snapshot", {}),
            )
            dedup_key = (
                str(d.get("claim_category") or ""),
                str(d.get("evidence_ref") or ""),
                status_val.value,
            )
            if d.get("evidence_ref") and dedup_key in seen_keys:
                continue
            seen_keys.add(dedup_key)
            d["verification_status"] = status_val.value
            d["verification_reason"] = reason
            if isinstance(d.get("claim_timestamp"), datetime):
                d["claim_timestamp"] = d["claim_timestamp"].isoformat()
            results.append(d)
        return results


claim_service = ClaimService()
