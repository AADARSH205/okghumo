# Privacy & Authorization Review

## Checks Performed
1. **Built Frontend Secret Scan**: Scanned `frontend/dist/` for `JWT_SECRET`, `INTERNAL_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `BOLNA_API_KEY`, and dev secrets → **0 matches (`NO_SECRETS_IN_FRONTEND_DIST`)**.
2. **Customer Session Isolation (T10)**: Verified `SessionService.validate_session` hashes `X-Session-Token` with SHA-256 and returns `403 Forbidden` on cross-customer token use and `401 Unauthorized` when missing.
3. **Owner Endpoint Protection**: Verified `/api/dashboard/state`, `/api/demo/reset`, `/api/reschedules/*`, `/api/triage/*`, `/api/knowledge-gaps/*`, and `/api/claims/verify` reject unauthenticated requests with `401`.
4. **Voice Consent Gate**: Verified `POST /api/voice/session` and `POST /api/webhooks/voice` enforce `consent_given=true` server-side (`403` when declined).
5. **DNC Enforcement**: Verified `POST /api/triage/{id}/outbound-outcome` rejects simulated outbound call outcomes for `do_not_call=true` leads (`400`).
6. **Minimal Screening Retention**: `safety_screenings` stores only `decision`, `reason`, `rule_triggered`, `participant_count`, `has_medical_flag`, `policy_version`, and `created_at`—no raw medical records.
7. **Synthetic Identities**: All 8 seeded leads (`LEAD_AARAV` through `LEAD_SNEHA`) use synthetic `+9198000001xx` numbers and `is_synthetic: true`.
