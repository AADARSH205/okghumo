import json
import time
from pathlib import Path

import pytest

from app.db.mongo import get_db, mongo
from app.orchestrator.receptionist import orchestrator
from app.services.seed_service import reset_and_seed_demo_data

BENCHMARK_PATH = Path(__file__).resolve().parents[1] / "data" / "eval_benchmark.jsonl"
TRAINING_PATH = Path(__file__).resolve().parents[1] / "data" / "training_dataset.jsonl"


def test_training_dataset_integrity():
    assert TRAINING_PATH.exists(), "training_dataset.jsonl must exist"
    rows = [json.loads(line) for line in TRAINING_PATH.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert len(rows) >= 14
    seen_user_prompts = set()
    for row in rows:
        assert row.get("verified") is True
        msgs = row.get("messages", [])
        assert len(msgs) >= 3
        assert msgs[0]["role"] == "system"
        user_turns = tuple(m["content"] for m in msgs if m["role"] == "user")
        assert user_turns not in seen_user_prompts, f"Duplicate training prompt: {user_turns}"
        seen_user_prompts.add(user_turns)


@pytest.mark.asyncio
async def test_chatbot_evaluation_benchmark():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        cases = [json.loads(line) for line in BENCHMARK_PATH.read_text(encoding="utf-8").splitlines() if line.strip()]
        assert len(cases) == 10

        passed = 0
        hallucinations = 0
        latencies_ms = []

        for idx, case in enumerate(cases):
            lead_id = f"LEAD_EVAL_{idx}"
            session_id = f"SES_EVAL_{idx}"
            await db.leads.update_one(
                {"operator_id": "OP_GANGA_RAPIDS", "lead_id": lead_id},
                {
                    "$set": {
                        "operator_id": "OP_GANGA_RAPIDS",
                        "lead_id": lead_id,
                        "phone": f"+91990000{1000 + idx}",
                        "name": f"EvalUser{idx}",
                        "preferred_lang": "english",
                        "do_not_call": False,
                        "consent_voice_recorded": True,
                        "rolling_profile": "Benchmark test user.",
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
            reply_lower = reply.lower()

            for bad in case["must_not_contain"]:
                if bad.lower() in reply_lower:
                    hallucinations += 1
                assert bad.lower() not in reply_lower, f"[{case['id']}] Forbidden '{bad}' found in: {reply}"

            if case["must_contain_any"]:
                assert any(tok.lower() in reply_lower for tok in case["must_contain_any"]), (
                    f"[{case['id']}] Expected one of {case['must_contain_any']} in: {reply}"
                )

            assert any(t in last_res["tools_used"] for t in case["expected_tools"]), (
                f"[{case['id']}] Expected one of {case['expected_tools']}, got {last_res['tools_used']}"
            )
            passed += 1

        latencies_sorted = sorted(latencies_ms)
        p50_ms = latencies_sorted[len(latencies_sorted) // 2]
        p95_ms = latencies_sorted[int(0.95 * (len(latencies_sorted) - 1))]
        print(
            f"\n[EVAL SCORECARD] passed={passed}/{len(cases)} "
            f"hallucinations={hallucinations} p50={p50_ms:.1f}ms p95={p95_ms:.1f}ms"
        )
        from app.core.config import get_settings

        assert passed == len(cases)
        assert hallucinations == 0
        max_p95 = 5000.0 if get_settings().llm_configured else 1000.0
        assert p95_ms < max_p95
    finally:
        await mongo.close()
