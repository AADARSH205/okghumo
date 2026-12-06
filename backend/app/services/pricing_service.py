from typing import Any, Dict, Optional

from app.core.config import get_settings
from app.db.mongo import get_db
from app.services.knowledge_base import VERIFIED_CATALOG


def localized_messages(en: str, hi_en: str, hi: str) -> Dict[str, str]:
    return {"english": en, "hinglish": hi_en, "hindi": hi}


def compute_price_breakdown(
    *,
    unit_price_inr: int,
    seats: int,
    activity_doc: Optional[Dict[str, Any]] = None,
    coupon_doc: Optional[Dict[str, Any]] = None,
    claimed_price_inr: Optional[int] = None,
) -> Dict[str, Any]:
    """Pure deterministic server-side price calculation. Never trusts LLM/client prices."""
    act = activity_doc or {}
    qty = max(1, int(seats))
    unit = max(0, int(unit_price_inr))
    subtotal_inr = unit * qty

    # 1. Configured group discount tiers on activity (0 if none configured)
    group_discount_pct = 0.0
    for tier in sorted(act.get("group_discount_tiers") or [], key=lambda t: int(t.get("min_seats", 0)), reverse=True):
        if qty >= int(tier.get("min_seats", 0)):
            group_discount_pct = max(0.0, min(100.0, float(tier.get("discount_pct", 0.0))))
            break
    group_discount_inr = int(round(subtotal_inr * (group_discount_pct / 100.0)))

    # 2. Approved coupon discount from DB (0 if none or unapproved)
    coupon_discount_inr = 0
    applied_coupon: Optional[str] = None
    if coupon_doc and coupon_doc.get("status") == "ACTIVE":
        min_seats = int(coupon_doc.get("min_seats", 1))
        if qty >= min_seats:
            applied_coupon = str(coupon_doc.get("code"))
            if coupon_doc.get("discount_pct"):
                pct = max(0.0, min(100.0, float(coupon_doc["discount_pct"])))
                coupon_discount_inr = int(round((subtotal_inr - group_discount_inr) * (pct / 100.0)))
            elif coupon_doc.get("flat_discount_inr"):
                coupon_discount_inr = max(0, int(coupon_doc["flat_discount_inr"]))

    discount_inr = min(subtotal_inr, group_discount_inr + coupon_discount_inr)
    taxable_amount_inr = subtotal_inr - discount_inr

    # 3. Configured taxes & fees on activity (0 if inclusive / unconfigured)
    tax_pct = max(0.0, float(act.get("tax_pct", 0.0) or 0.0))
    fee_per_person_inr = max(0, int(act.get("fee_per_person_inr", 0) or 0))
    taxes_and_fees_inr = int(round(taxable_amount_inr * (tax_pct / 100.0))) + (fee_per_person_inr * qty)

    final_total_inr = max(0, taxable_amount_inr + taxes_and_fees_inr)
    override_rejected = claimed_price_inr is not None and int(claimed_price_inr) != final_total_inr

    return {
        "currency": "INR",
        "seats": qty,
        "unit_price_inr": unit,
        "subtotal_inr": subtotal_inr,
        "group_discount_pct": group_discount_pct,
        "group_discount_inr": group_discount_inr,
        "applied_coupon": applied_coupon,
        "coupon_discount_inr": coupon_discount_inr,
        "discount_inr": discount_inr,
        "tax_pct": tax_pct,
        "taxes_and_fees_inr": taxes_and_fees_inr,
        "final_total_inr": final_total_inr,
        "price_override_rejected": override_rejected,
    }


class PricingService:
    async def calculate_trip_price(
        self,
        *,
        operator_id: Optional[str] = None,
        activity_id: str,
        slot_id: Optional[str] = None,
        seats: int = 1,
        coupon_code: Optional[str] = None,
        claimed_price_inr: Optional[int] = None,
    ) -> Dict[str, Any]:
        db = get_db()
        settings = get_settings()
        op_id = operator_id or settings.default_operator_id

        slot_doc = None
        if slot_id:
            slot_doc = await db.slots.find_one({"operator_id": op_id, "slot_id": slot_id})
            if not slot_doc:
                return {
                    "valid": False,
                    "status": "SLOT_NOT_FOUND",
                    "activity_id": activity_id,
                    "slot_id": slot_id,
                    "messages": localized_messages(
                        f"Slot {slot_id} does not exist in live inventory.",
                        f"Slot {slot_id} live inventory mein maujood nahi hai.",
                        f"स्लॉट {slot_id} लाइव इन्वेंट्री में उपलब्ध नहीं है।",
                    ),
                }
            if activity_id and slot_doc.get("activity_id") != activity_id:
                return {
                    "valid": False,
                    "status": "SLOT_ACTIVITY_MISMATCH",
                    "activity_id": activity_id,
                    "slot_id": slot_id,
                    "messages": localized_messages(
                        f"Slot {slot_id} belongs to {slot_doc.get('activity_id')}, not {activity_id}.",
                        f"Slot {slot_id} {activity_id} ke liye valid nahi hai.",
                        f"स्लॉट {slot_id} {activity_id} के लिए मान्य नहीं है।",
                    ),
                }

        act_doc = await db.activities.find_one({"operator_id": op_id, "activity_id": activity_id})
        if not act_doc:
            norm_id = (activity_id or "").strip().upper()
            cat = next((c for c in VERIFIED_CATALOG if c.activity_id.upper() == norm_id), None)
            if cat:
                act_doc = {
                    "activity_id": cat.activity_id,
                    "name": cat.name,
                    "price_per_person": cat.price_inr,
                }

        if not act_doc and not slot_doc:
            return {
                "valid": False,
                "status": "ACTIVITY_NOT_FOUND",
                "activity_id": activity_id,
                "messages": localized_messages(
                    f"Activity {activity_id} is not in the verified catalog.",
                    f"Activity {activity_id} verified catalog mein nahi mili.",
                    f"गतिविधि {activity_id} सत्यापित कैटलॉग में नहीं मिली।",
                ),
            }

        unit_price = int(
            slot_doc["price_per_person"]
            if slot_doc and slot_doc.get("price_per_person") is not None
            else act_doc["price_per_person"]
        )

        coupon_doc = None
        coupon_rejected = False
        if coupon_code and coupon_code.strip():
            code_norm = coupon_code.strip().upper()
            coupon_doc = await db.coupons.find_one(
                {"operator_id": op_id, "code": code_norm, "status": "ACTIVE"}
            )
            if not coupon_doc:
                coupon_rejected = True

        breakdown = compute_price_breakdown(
            unit_price_inr=unit_price,
            seats=seats,
            activity_doc=act_doc,
            coupon_doc=coupon_doc,
            claimed_price_inr=claimed_price_inr,
        )
        act_name = (act_doc or {}).get("name", activity_id)
        total = breakdown["final_total_inr"]
        return {
            "valid": True,
            "status": "VERIFIED_PRICE",
            "activity_id": activity_id,
            "activity_name": act_name,
            "slot_id": slot_id,
            "coupon_rejected": coupon_rejected,
            **breakdown,
            "messages": localized_messages(
                f"Verified total for {seats} guest(s) on {act_name}: INR {total:,} (INR {unit_price:,}/person).",
                f"{act_name} ke {seats} logon ka verified total INR {total:,} hai (INR {unit_price:,}/person).",
                f"{act_name} के {seats} मेहमानों के लिए सत्यापित कुल राशि INR {total:,} है (INR {unit_price:,}/व्यक्ति)।",
            ),
        }


pricing_service = PricingService()
