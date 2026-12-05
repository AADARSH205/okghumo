# OkGhumo — Architecture Notes

## System Architecture

OkGhumo enforces a strict separation of authority:
- **Customer & Voice Channels**: React UI + Simulator, or Bolna Voice Webhook (`POST /api/webhooks/voice`).
- **Shared Conversation Orchestrator** (`backend/app/orchestrator/receptionist.py`): Single orchestration path for both chat and voice. Grounded in approved FAQs, scoped customer memory, and authoritative backend services.
- **Authoritative Backend Services**:
  - `AvailabilityService`: Sweeps expired holds first, computes authoritative seat availability from MongoDB.
  - `HoldService`: Multi-document MongoDB replica set ACID transactions (`run_transaction` with `TransientTransactionError` retry) for hold creation, 6→9 group resize, confirmation, and cancellation.
  - `SafetyService`: Server-side enforcement of age, weight, guardian, and medical rules (`ALLOWED`, `BLOCKED`, `REVIEW`), persisting minimal screening records.
  - `SessionService` & `MemoryService`: Cryptographically random session tokens (`SHA-256` hashed in DB) isolating customer sessions and scoping memory strictly to `(operator_id, lead_id)`.
  - `TriageService` & `TimelineService`: Persistent interaction timelines, triage grouping (`NEEDS_OWNER_CALL`, `AUTO_HANDLED`, `SAFETY_BLOCKED`), knowledge gaps, and auditable `owner_actions`.
  - `ClaimService`: Immutable `evidence_snapshot` recorded at claim time so historical claims remain verifiable even after holds expire.
  - `RescheduleService`: Dry-run batch cancellation preview (`POST /api/reschedules/preview`), versioned phrase confirmation, per-group transactional execution, stop-between-transactions, and `NEEDS_OWNER_CALL` flagging for unmovable groups.

## Hold & Booking Lifecycle

1. `OPEN` slot capacity = `confirmed_seats + held_seats + available`.
2. **Temporary Hold (`ACTIVE`)**: Increments `held_seats`, decrements `available`. Never represented as a confirmed booking. Expires after `HOLD_TTL_MINUTES` (15 min) and automatically returns seats to `available`.
3. **Confirmed Booking (`CONFIRMED`)**: Moves seats from `held_seats` to `confirmed_seats`.
4. **Rescheduled (`RESCHEDULED`)**: Atomic whole-group move from cancelled slot to target open slot.

## LIVE vs SIMULATED Modes

- `APP_MODE=SIMULATED` (default): Uses deterministic grounded orchestrator, simulated outbound outcomes (labeled `SIMULATED`), and simulated/consent-gated voice sessions.
- `APP_MODE=LIVE`: Activates Bolna live voice readiness when `BOLNA_API_KEY` and `BOLNA_AGENT_ID` are configured, and optional LLM phrasing when `GEMINI_API_KEY` or `GROQ_API_KEY` is set—still 100% constrained by backend services.
