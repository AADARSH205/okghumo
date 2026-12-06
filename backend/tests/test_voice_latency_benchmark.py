import json
import statistics
import time

import pytest
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import mongo
from app.main import app
from app.orchestrator.guardrails import _SESSION_RATE_BUCKETS
from app.services.seed_service import reset_and_seed_demo_data


def _percentile(sorted_vals: list[float], pct: float) -> float:
    idx = int(round((pct / 100.0) * (len(sorted_vals) - 1)))
    return sorted_vals[max(0, min(idx, len(sorted_vals) - 1))]


def _summarize(name: str, samples: list[float], target_p95_ms: float) -> dict:
    s = sorted(samples)
    return {
        "benchmark": name,
        "mode": "deterministic_local_orchestrator (no live external LLM/STT/TTS calls)",
        "count": len(s),
        "p50_ms": round(_percentile(s, 50), 2),
        "p95_ms": round(_percentile(s, 95), 2),
        "p99_ms": round(_percentile(s, 99), 2),
        "mean_ms": round(statistics.mean(s), 2),
        "min_ms": round(s[0], 2),
        "max_ms": round(s[-1], 2),
        "target_p95_ms": target_p95_ms,
        "pass": _percentile(s, 95) < target_p95_ms,
    }


@pytest.mark.asyncio
async def test_voice_50_turn_deterministic_and_sse_ttft_latency():
    await mongo.connect()
    settings = get_settings()
    orig_gem, orig_groq = settings.gemini_api_key, settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    created_sids: list[str] = []
    try:
        await reset_and_seed_demo_data()
        prompts = [
            "River rafting ka price kya hai?",
            "What is the weight limit for 83m bungee?",
            "Check Saturday rafting availability for 4 people",
            "My weight is 38 kg, can I do bungee?",
            "Namaste!",
        ]
        det_times_ms: list[float] = []
        sse_ttft_ms: list[float] = []
        sse_total_ms: list[float] = []

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Create 5 sessions (10 measured turns each = 50 turns, staying under 20/60s per-session cap)
            sessions = []
            for idx in range(5):
                res = await client.post(
                    "/api/conversations",
                    json={"phone": f"+9198333000{idx:02d}", "name": f"BenchUser{idx}", "channel": "voice"},
                    headers={"X-Forwarded-For": f"198.51.101.{idx + 1}"},
                )
                assert res.status_code == 200
                s = res.json()
                sessions.append(s)
                created_sids.append(s["session_id"])

            # Warmup (1 per session = 5 calls)
            for s in sessions:
                r = await client.post(
                    f"/api/conversations/{s['session_id']}/messages",
                    headers={"X-Session-Token": s["session_token"]},
                    json={"text": "Hi"},
                )
                assert r.status_code == 200

            # 50 deterministic REST turns
            for i in range(50):
                s = sessions[i % len(sessions)]
                t0 = time.perf_counter()
                r = await client.post(
                    f"/api/conversations/{s['session_id']}/messages",
                    headers={"X-Session-Token": s["session_token"]},
                    json={"text": prompts[i % len(prompts)]},
                )
                det_times_ms.append((time.perf_counter() - t0) * 1000.0)
                assert r.status_code == 200
                assert "spoken_reply" in r.json()

            # 50 SSE streaming turns (chunk must appear before done; measure TTFT & total)
            # Use 5 fresh sessions so session bucket stays well under 20/60s
            sse_sessions = []
            for idx in range(5):
                res = await client.post(
                    "/api/conversations",
                    json={"phone": f"+9198333001{idx:02d}", "name": f"SseBench{idx}", "channel": "voice"},
                    headers={"X-Forwarded-For": f"198.51.102.{idx + 1}"},
                )
                assert res.status_code == 200
                s = res.json()
                sse_sessions.append(s)
                created_sids.append(s["session_id"])

            for i in range(50):
                s = sse_sessions[i % len(sse_sessions)]
                t0 = time.perf_counter()
                first_chunk_t = None
                saw_chunk = False
                saw_done = False
                async with client.stream(
                    "POST",
                    f"/api/conversations/{s['session_id']}/messages/stream",
                    headers={"X-Session-Token": s["session_token"]},
                    json={"text": prompts[i % len(prompts)]},
                ) as resp:
                    assert resp.status_code == 200
                    async for line in resp.aiter_lines():
                        if not line.startswith("data:"):
                            continue
                        evt = json.loads(line[5:].strip())
                        if evt.get("type") == "chunk":
                            if first_chunk_t is None:
                                first_chunk_t = (time.perf_counter() - t0) * 1000.0
                            saw_chunk = True
                        elif evt.get("type") == "done":
                            assert saw_chunk is True, "Expected chunk SSE event before done"
                            saw_done = True
                total_t = (time.perf_counter() - t0) * 1000.0
                assert saw_done is True
                assert first_chunk_t is not None
                sse_ttft_ms.append(first_chunk_t)
                sse_total_ms.append(total_t)

        det_stats = _summarize("REST deterministic turn", det_times_ms, 500.0)
        ttft_stats = _summarize("SSE stream TTFT", sse_ttft_ms, 250.0)
        total_stats = _summarize("SSE stream total", sse_total_ms, 500.0)
        print("\nVOICE_BENCHMARK_REST_SSE:", det_stats, ttft_stats, total_stats)

        assert det_stats["pass"] is True
        assert ttft_stats["pass"] is True
        assert total_stats["pass"] is True
    finally:
        for sid in created_sids:
            _SESSION_RATE_BUCKETS.pop(sid, None)
        await reset_and_seed_demo_data()
        settings.gemini_api_key = orig_gem
        settings.groq_api_key = orig_groq
        await mongo.close()


def test_voice_50_turn_websocket_ttft_and_total_latency():
    settings = get_settings()
    orig_gem, orig_groq = settings.gemini_api_key, settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    created_sids: list[str] = []
    try:
        prompts = [
            "River rafting ka price kya hai?",
            "What is the weight limit for 83m bungee?",
            "Check Saturday rafting availability for 4 people",
            "My weight is 38 kg, can I do bungee?",
            "Namaste!",
        ]
        ws_ttft_ms: list[float] = []
        ws_total_ms: list[float] = []

        with TestClient(app) as client:
            # 5 voice sessions (10 turns each = 50 turns, staying under per-session & per-socket limits)
            for s_idx in range(5):
                sess = client.post(
                    "/api/voice/session",
                    json={"phone": f"+9198333002{s_idx:02d}", "name": f"WsBench{s_idx}", "consent_given": True},
                    headers={"X-Forwarded-For": f"198.51.103.{s_idx + 1}"},
                ).json()
                sid = sess["session_id"]
                tok = sess["session_token"]
                created_sids.append(sid)

                with client.websocket_connect(f"/api/ws/voice/{sid}?token={tok}") as ws:
                    for t_idx in range(10):
                        turn_id = f"bench_{s_idx}_{t_idx}"
                        t0 = time.perf_counter()
                        ws.send_json({
                            "type": "user_utterance",
                            "turn_id": turn_id,
                            "text": prompts[(s_idx * 10 + t_idx) % len(prompts)],
                        })
                        first_chunk_t = None
                        while True:
                            frame = ws.receive_json()
                            if frame["type"] == "text_chunk" and first_chunk_t is None:
                                first_chunk_t = (time.perf_counter() - t0) * 1000.0
                            elif frame["type"] == "turn_done":
                                total_t = (time.perf_counter() - t0) * 1000.0
                                assert frame["result"]["spoken_reply"]
                                break
                            elif frame["type"] == "error":
                                raise AssertionError(f"Unexpected WS error frame: {frame}")
                        assert first_chunk_t is not None
                        ws_ttft_ms.append(first_chunk_t)
                        ws_total_ms.append(total_t)

        ws_ttft_stats = _summarize("WS voice TTFT", ws_ttft_ms, 250.0)
        ws_total_stats = _summarize("WS voice total", ws_total_ms, 500.0)
        print("\nVOICE_BENCHMARK_WS:", ws_ttft_stats, ws_total_stats)

        assert ws_ttft_stats["pass"] is True
        assert ws_total_stats["pass"] is True
    finally:
        for sid in created_sids:
            _SESSION_RATE_BUCKETS.pop(sid, None)
        settings.gemini_api_key = orig_gem
        settings.groq_api_key = orig_groq
