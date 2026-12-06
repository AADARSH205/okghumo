import re

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.orchestrator.receptionist import orchestrator
from app.services.seed_service import DATASET_VERSION, SYNTHETIC_CLASSIFICATION, SYNTHETIC_DATA_SOURCE, reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_seeded_operational_records_carry_synthetic_provenance_and_no_real_pii():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        op_id = get_settings().default_operator_id

        for col_name in ("operators", "activities", "slots", "leads", "bookings", "holds", "passport_participants", "expenses"):
            doc = await db[col_name].find_one({"operator_id": op_id}, {"_id": 0})
            assert doc is not None, f"Missing seeded doc in {col_name}"
            assert doc["data_source"] == SYNTHETIC_DATA_SOURCE
            assert doc["data_classification"] == SYNTHETIC_CLASSIFICATION
            assert doc["is_synthetic"] is True
            assert doc["dataset_version"] == DATASET_VERSION
            assert doc.get("generated_at") is not None

        # Verify all seeded customer phones follow synthetic demo numbering (+9198000001xx / +9199...)
        leads = await db.leads.find({"operator_id": op_id}, {"_id": 0, "phone": 1}).to_list(length=None)
        for ld in leads:
            phone = str(ld.get("phone") or "")
            assert re.match(r"^\+919(?:8000|9\d{3})\d+$", phone), f"Non-synthetic demo phone found: {phone}"
    finally:
        await mongo.close()


@pytest.mark.asyncio
async def test_dashboard_and_ai_assistant_communicate_data_provenance():
    await mongo.connect()
    s = get_settings()
    orig_dis = s.disable_gemini
    s.disable_gemini = True
    try:
        await reset_and_seed_demo_data()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            login = await client.post("/api/auth/login", json={"username": s.owner_username, "password": s.owner_password})
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

            dash = (await client.get("/api/dashboard/state", headers=headers)).json()
            assert dash["demo_mode"] is True
            assert dash["metrics"]["total_enquiries"] == 14
            assert dash["metrics"]["auto_handled"] == 9
            assert dash["data_provenance"]["data_classification"] == "SYNTHETIC_DEMO"
            assert dash["data_provenance"]["is_synthetic"] is True
            assert dash["data_provenance"]["research_classification"] == "REAL_WORLD_RESEARCH"

            conv = (await client.post("/api/conversations", json={"phone": "+919800000199", "name": "Judge"})).json()

            # English provenance question
            en_res = await orchestrator.handle_message(
                session_id=conv["session_id"],
                lead_id=conv["lead_id"],
                text="Is your data real or simulated?",
                channel="chat",
            )
            assert "data_provenance" in en_res["tools_used"]
            assert "synthetic per hackathon rules" in en_res["reply"].lower()
            assert "operator interviews and market research" in en_res["reply"].lower()

            # Hinglish provenance question
            hi_res = await orchestrator.handle_message(
                session_id=conv["session_id"],
                lead_id=conv["lead_id"],
                text="Yeh data real hai ya simulated?",
                channel="chat",
            )
            assert "data_provenance" in hi_res["tools_used"]
            assert "synthetic" in hi_res["reply"].lower()
            assert "operator interviews" in hi_res["reply"].lower()
    finally:
        s.disable_gemini = orig_dis
        await mongo.close()


@pytest.mark.asyncio
async def test_lifespan_upgrades_stale_concept_demo_dataset_even_in_live_mode():
    await mongo.connect()
    s = get_settings()
    orig_env, orig_mode = s.app_env, s.app_mode
    try:
        s.app_env = "development"
        s.app_mode = "SIMULATED"
        await reset_and_seed_demo_data()
        db = get_db()
        # Simulate older Railway Atlas concept demo record without dataset_version & fewer enquiries
        await db.operators.update_one(
            {"operator_id": s.default_operator_id},
            {"$unset": {"dataset_version": ""}},
        )
        await db.enquiries.delete_many({"operator_id": s.default_operator_id, "enquiry_id": {"$ne": "ENQ_SNEHA_01"}})

        s.app_env = "production"
        s.app_mode = "LIVE"
        async with app.router.lifespan_context(app):
            assert await db.enquiries.count_documents({"operator_id": s.default_operator_id}) == 14
            assert await db.triage_items.count_documents({"operator_id": s.default_operator_id, "group": "AUTO_HANDLED"}) == 9
            op = await db.operators.find_one({"operator_id": s.default_operator_id})
            assert op["dataset_version"] == DATASET_VERSION
    finally:
        s.app_env, s.app_mode = orig_env, orig_mode
        await mongo.close()
