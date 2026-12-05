# OkGhumo — Business Case (Provisional)

> **Status:** Official 5 organizer business-case questions are **pending organizer confirmation**. Evidence types are strictly separated below.

## 1. Problem Statement (Hypothesis + Demo Observation)
Adventure operators lose bookings on busy Saturdays due to missed calls, manual capacity tracking, and last-minute weather cancellations, while risking safety if screening is inconsistent.

## 2. Measured App Results (Verified in Tests & Benchmarks)
- **Zero-oversell concurrency**: Verified in T4 (concurrent race for last 3 seats).
- **Sub-10ms p95 backend latency** (T11, 50 measured calls on local MongoDB replica set `rs0`):
  - Context assembly p95: `1.51 ms` (target `< 500 ms`)
  - Availability p95: `1.84 ms` (target `< 800 ms`)
  - Hold creation p95: `6.02 ms` (target `< 800 ms`)

## 3. Illustrative Impact Calculator Assumptions
- Example Saturday assumption: `12` missed enquiries × `50%` recovery rate × `INR 3,000` avg booking value = `6` estimated recovered bookings (`INR 18,000` illustrative value).
- **Disclaimer**: *Illustrative, not revenue.*

## 4. Genuine Operator Interviews & Willingness to Pay
- **Status**: **Pending real-world evidence** (0 of 2 genuine operator interviews conducted yet). No willingness-to-pay claim is made without genuine operator evidence.

## 5. Pending Validation
- Conduct 2 genuine operator interviews using `OPERATOR_INTERVIEW_GUIDE.md`.
- Align final 5 sections with official organizer prompt once released.
