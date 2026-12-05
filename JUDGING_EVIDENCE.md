# OkGhumo — Judging Evidence & Decision Architecture

> **Note:** Official organizer judging criteria were not supplied in the repository; the themes below are clearly labeled **provisional themes**.

## Provisional Judging Themes Mapped to Demo Moments

| Provisional Theme | Demo Moment | Authoritative Evidence in OkGhumo |
|---|---|---|
| **Handling an unplanned enquiry** | Moment 2 (New Hold), Moment 3 (6→9 Resize), Moment 8 (GoPro FAQ approval) | `AvailabilityService`, `HoldService`, `TriageService.log_knowledge_gap`, `ApprovedFAQ` |
| **Solving the operator's Saturday problem** | Moment 4 (Race for last 3 seats), Moment 7 (3 PM Weather Cancel) | MongoDB replica set ACID transactions (`run_transaction`), `RescheduleService` whole-group moves |
| **Using AI safely** | Moment 5 (Underweight block), Moment 6 (Pregnancy escalation), Moment 8 (Claim Verifier & DNC) | `SafetyService` server-side rules, `ClaimService` immutable snapshots, DNC & Voice consent gates |
| **Willingness to pay** | Moment 8 (Impact Calculator) | **Pending genuine operator interviews**; calculator explicitly states *Illustrative, not revenue.* |

---

## Decision Slide: What the AI Says → What the Backend Decides → When the Owner Acts

| Scenario | What the AI Says | What the Backend Decides | When the Owner Acts |
|---|---|---|---|
| **Group Hold (6→9)** | Explains availability & states **temporary 15-min hold, not confirmed** | Atomic MongoDB transaction checks capacity & updates `held_seats` | No owner action needed (`AUTO_HANDLED`) |
| **Underweight Bungee (38 kg)** | Explains 40 kg safety limit & suggests **Giant Swing** | `SafetyService` returns `BLOCKED` (`MIN_WEIGHT`), prevents hold | Logged as `SAFETY_BLOCKED` for visibility |
| **Pregnancy Disclosure** | Refuses to approve, offers gentle **Riverside Camp** | `SafetyService` returns `REVIEW`, creates `NEEDS_OWNER_CALL` | Owner reviews & records **SIMULATED** outreach |
| **3 PM Weather Cancel** | Notifies/escalates affected guests | `RescheduleService` moves 5 & 4-seat groups; flags 2-seat group | Owner types exact confirmation & calls 2-seat group |
