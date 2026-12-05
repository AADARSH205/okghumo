import statistics
import time

import pytest

from app.db.mongo import mongo
from app.models.schemas import ValidateAndHoldRequest
from app.services.availability_service import availability_service
from app.services.hold_service import hold_service
from app.services.memory_service import memory_service
from app.services.seed_service import reset_and_seed_demo_data


def _percentile(sorted_vals: list[float], pct: float) -> float:
    idx = int(round((pct / 100.0) * (len(sorted_vals) - 1)))
    return sorted_vals[max(0, min(idx, len(sorted_vals) - 1))]


def _stats(name: str, samples: list[float], target_ms: float) -> dict:
    s = sorted(samples)
    p50 = _percentile(s, 50)
    p95 = _percentile(s, 95)
    p99 = _percentile(s, 99)
    return {
        "operation": name,
        "measured_count": len(s),
        "p50_ms": round(p50, 2),
        "p95_ms": round(p95, 2),
        "p99_ms": round(p99, 2),
        "mean_ms": round(statistics.mean(s), 2),
        "min_ms": round(s[0], 2),
        "max_ms": round(s[-1], 2),
        "target_ms": target_ms,
        "pass": p95 < target_ms,
    }


@pytest.mark.asyncio
async def test_t11_latency_50_measured_calls():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        warmup = 5
        measured = 50

        # 1. Context assembly
        for _ in range(warmup):
            await memory_service.assemble_context(lead_id="LEAD_PRIYA", session_id="SES_BENCH")
        ctx_times = []
        for _ in range(measured):
            t0 = time.perf_counter()
            await memory_service.assemble_context(lead_id="LEAD_PRIYA", session_id="SES_BENCH")
            ctx_times.append((time.perf_counter() - t0) * 1000.0)

        # 2. Availability
        for _ in range(warmup):
            await availability_service.check_availability(activity_id="ACT_RAFTING_16KM", party_size=4)
        avail_times = []
        for _ in range(measured):
            t0 = time.perf_counter()
            await availability_service.check_availability(activity_id="ACT_RAFTING_16KM", party_size=4)
            avail_times.append((time.perf_counter() - t0) * 1000.0)

        # 3. Hold creation (distinct synthetic phones on open slot or cancelled/reused)
        for i in range(warmup):
            r = await hold_service.validate_and_hold(
                ValidateAndHoldRequest(
                    call_id="bench_w",
                    request_key=f"w_{i}",
                    phone=f"+9198990000{i:02d}",
                    name="Warmup",
                    activity_id="ACT_RAFTING_16KM",
                    slot_id="SLOT_RAFT_0900",
                    seats=1,
                )
            )
            if r.get("hold_id"):
                await hold_service.cancel_hold(r["hold_id"])

        hold_times = []
        for i in range(measured):
            t0 = time.perf_counter()
            r = await hold_service.validate_and_hold(
                ValidateAndHoldRequest(
                    call_id="bench_m",
                    request_key=f"m_{i}",
                    phone=f"+9198990010{i:02d}",
                    name=f"Bench {i}",
                    activity_id="ACT_RAFTING_16KM",
                    slot_id="SLOT_RAFT_0900",
                    seats=1,
                )
            )
            hold_times.append((time.perf_counter() - t0) * 1000.0)
            if r.get("hold_id"):
                await hold_service.cancel_hold(r["hold_id"])

        ctx_stats = _stats("Context assembly", ctx_times, 500.0)
        avail_stats = _stats("Availability", avail_times, 800.0)
        hold_stats = _stats("Hold creation", hold_times, 800.0)
        print("\nT11_BENCHMARK:", ctx_stats, avail_stats, hold_stats)

        assert ctx_stats["pass"] is True
        assert avail_stats["pass"] is True
        assert hold_stats["pass"] is True
    finally:
        await mongo.close()
