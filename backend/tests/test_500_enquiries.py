import json
import time
from pathlib import Path

import pytest

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.orchestrator.receptionist import orchestrator
from app.services.seed_service import reset_and_seed_demo_data

CASES_PATH = Path(__file__).resolve().parents[1] / "data" / "eval_500_cases.jsonl"


@pytest.mark.asyncio
async def test_500_realistic_customer_enquiries():
    assert CASES_PATH.exists(), "eval_500_cases.jsonl must exist"
    cases = [
        json.loads(line)
        for line in CASES_PATH.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    assert len(cases) == 500, f"Expected 500 cases, got {len(cases)}"

    await mongo.connect()
    try:
        db = get_db()
        latencies_ms = []
        failures = []

        settings = get_settings()
        orig_gemini = settings.gemini_api_key
        orig_groq = settings.groq_api_key
        settings.gemini_api_key = ""
        settings.groq_api_key = ""

        try:
            for idx, case in enumerate(cases):
                if idx == 0 or case.get("reset_before"):
                    await reset_and_seed_demo_data()

                lead_id = f"LEAD_E500_{idx}"
                session_id = f"SES_E500_{idx}"
                await db.leads.update_one(
                    {"operator_id": "OP_GANGA_RAPIDS", "lead_id": lead_id},
                    {
                        "$set": {
                            "operator_id": "OP_GANGA_RAPIDS",
                            "lead_id": lead_id,
                            "phone": f"+91992200{idx:04d}",
                            "name": f"Guest{idx}",
                            "preferred_lang": "english",
                            "do_not_call": False,
                            "consent_voice_recorded": True,
                            "rolling_profile": "500-case eval guest.",
                            "active_intent": {},
                            "latest_summaries": [],
                            "pending_followups": [],
                        }
                    },
                    upsert=True,
                )

                last_res = None
                for turn in case["turns"]:
                    t0 = time.perf_counter()
                    last_res = await orchestrator.handle_message(
                        operator_id="OP_GANGA_RAPIDS",
                        session_id=session_id,
                        lead_id=lead_id,
                        text=turn,
                        channel="chat",
                    )
                    latencies_ms.append((time.perf_counter() - t0) * 1000.0)

                assert last_res is not None
                reply = last_res["reply"]
                reply_l = reply.lower()
                tools = last_res["tools_used"]

                for bad in case.get("must_not_contain", []):
                    if bad.lower() in reply_l:
                        failures.append(f"[{case['id']}] Forbidden '{bad}' in: {reply}")

                must_any = case.get("must_contain_any", [])
                if must_any and not any(tok.lower() in reply_l for tok in must_any):
                    failures.append(f"[{case['id']}] Missing any of {must_any} in: {reply}")

                exp_tools = case.get("expected_tools", [])
                if exp_tools and not any(t in tools for t in exp_tools):
                    failures.append(f"[{case['id']}] Expected tool in {exp_tools}, got {tools}")
        finally:
            settings.gemini_api_key = orig_gemini
            settings.groq_api_key = orig_groq

        s_lat = sorted(latencies_ms)
        p50 = s_lat[len(s_lat) // 2]
        p95 = s_lat[int(0.95 * (len(s_lat) - 1))]
        p99 = s_lat[int(0.99 * (len(s_lat) - 1))]
        print(
            f"\n[500-CASE BENCHMARK] total={len(cases)} passed={len(cases) - len(failures)} "
            f"failed={len(failures)} p50={p50:.1f}ms p95={p95:.1f}ms p99={p99:.1f}ms"
        )
        assert not failures, "Failures:\n" + "\n".join(failures[:25])
        assert p95 < 500.0, f"Deterministic p95 too high: {p95:.1f}ms"
    finally:
        await mongo.close()
