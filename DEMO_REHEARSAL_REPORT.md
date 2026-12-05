# OkGhumo — Demo Rehearsal Report

## Rehearsal Summary
- **Method**: Executed `backend/tests/test_phase12_rehearsal.py::test_phase12_two_full_demo_rehearsal_runs` against the FastAPI ASGI app and live MongoDB replica set (`rs0`), running all 8 demo moments twice consecutively from `POST /api/demo/reset` without manual DB edits.
- **Run 1 Result**: **PASS** (Reset → 6-seat Hold → 6→9 Resize → 3-seat Race → 38kg Underweight Block → Pregnancy Escalation → 3 PM Weather Cancel → 8 PM Owner Review).
- **Run 2 Result**: **PASS** (Full idempotent repeat from Reset).
- **Command**: `cd backend && .venv/bin/pytest -v tests/test_phase12_rehearsal.py` → `1 passed`.
