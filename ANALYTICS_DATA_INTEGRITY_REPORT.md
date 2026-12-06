# OkGhumo Analytics Data Integrity Report

## 1. Executive Summary
This report documents the financial, funnel, attribution, and reporting integrity fixes implemented in OkGhumo (`backend/app/api/analytics.py`, `frontend/src/api.ts`, `frontend/src/components/GrowthAnalyticsTab.tsx`) and verified via `backend/tests/test_analytics_integrity.py`.

---

## 2. Financial & Cost Accounting Fixes

### 2.1 Slot-Specific Variable Expense Allocation
- **Previous Defect:** Slot-specific `per_passenger` expenses were multiplied by total activity passengers across all trips instead of only the specific `slot_id`.
- **Fix (`backend/app/api/analytics.py`):**
  - Built `slot_passengers[(activity_id, slot_id)]` alongside `act_stats[aid]["passengers"]`.
  - When an expense specifies `slot_id` and `per_passenger=True`, `amount_inr` multiplies strictly by `slot_passengers[(aid, slot_id)]`.
  - General overhead expenses (no `activity_id` and no `slot_id`) are accumulated separately in `revenue_summary.unallocated_overhead_inr` and excluded from `recorded_direct_costs_inr` and activity-level `direct_costs_inr`, ensuring `recorded_direct_costs_inr` reconciles to the sum of activity direct costs.

### 2.2 Cost Completeness Transparency
- **Fix (`backend/app/api/analytics.py` & `frontend/src/api.ts`):**
  - Activities with bookings and zero logged direct cost records report `has_cost_data: false`, `cost_status: "incomplete"`, `direct_costs_inr: null`, `contribution_profit_inr: null`, and `missing_cost_categories`.

---

## 3. Booking, Funnel & Attribution Integrity

### 3.1 Rescheduled Booking Deduplication
- **Fix:** Identified superseded booking IDs via `rescheduled_from_booking_id` and `superseded_by_booking_id` so rescheduled booking chains are never double-counted in revenue or booking counts.

### 3.2 Journey-Based Conversion Funnel
- **Fix:** Deduplicated funnel stages by distinct customer journey IDs (`enquiry_journey_ids`, `lead_ids_in_leads`, `hold_journey_ids`, `confirmed_journey_ids`) so repeated holds by the same customer count as 1 journey in `Temporary Holds`, while raw hold attempts remain visible via `revenue_summary.raw_holds_count`.

### 3.3 Explicit Booking-Level Channel Attribution
- **Fix:** `_booking_channel(b)` reads only `b.get("conversion_channel") or b.get("channel")` and defaults to `"unattributed"` when absent. Revenue is never guessed or inferred from unrelated `customer_sessions`.

### 3.4 Rescue Recovery Date-Window & Deduplication
- **Fix:** `rescue_cases` are filtered to `[s_utc, e_utc]` (and optional `activity_id` via `source_slot_id`) and deduplicated by `booking_id`.

---

## 4. Query Completeness, Timezone & UI Synchronization

### 4.1 Removal of 1,000-Document Truncation
- **Fix:** Replaced `.to_list(1000)` with `.to_list(length=None)` and pushed the `expense_date` range filter (`$gte s_label, $lte e_label`) into the MongoDB query.

### 4.2 Asia/Kolkata (`IST`) Boundaries & Live Snapshot Labeling
- **Fix:** All period boundaries (`00:00:00+05:30` to `23:59:59+05:30`) and previous-period comparisons are computed in `Asia/Kolkata`.
- **Frontend (`frontend/src/components/GrowthAnalyticsTab.tsx`):**
  - Replaced hardcoded activity `<option>` lists with dynamic `analytics?.available_activities`.
  - Labeled Graph 3 as `3. Seat Occupancy by Trip (Current Live Snapshot)` (`occupancy_scope: "current_live_snapshot"`).

---

## 5. Verification Scenarios (`backend/tests/test_analytics_integrity.py`)
- **Scenario A:** Slot-specific variable expense (`₹100/pax` on 4-pax slot vs 8-pax slot = `₹400`) + general overhead separation (`₹1,500` in `unallocated_overhead_inr`).
- **Scenario B:** Missing costs flagged as `cost_status == "incomplete"` with `null` profit and `missing_cost_categories`.
- **Scenario C:** Repeated customer holds deduplicated to 1 journey while preserving `raw_holds_count == 2`.
- **Scenario D:** Missing booking channel remains `"unattributed"` even when a WhatsApp session exists.
- **Scenario E:** `Asia/Kolkata` midnight boundary inclusion/exclusion and previous-period percentage change.
- **Scenario F:** Rescheduled booking chain deduplicated (no double-counting).
- **Scenario G:** Rescue recovery date-window filtering and `booking_id` deduplication.
- **Scenario H:** `1,060` bookings returned without 1,000-document truncation.
