import pytest
from fastapi import HTTPException

from app.db.mongo import mongo
from app.services.memory_service import memory_service
from app.services.seed_service import reset_and_seed_demo_data
from app.services.session_service import session_service
from app.services.timeline_service import timeline_service


@pytest.mark.asyncio
async def test_t10_session_isolation_memory_scoping_and_timeline():
    await mongo.connect()
    try:
        await reset_and_seed_demo_data()

        # Create two separate customer sessions
        s_aarav = await session_service.create_session(
            phone="+919800000101", name="Aarav Sharma", channel="chat"
        )
        s_priya = await session_service.create_session(
            phone="+919800000102", name="Priya Nair", channel="chat"
        )

        # Valid token succeeds for own session
        validated = await session_service.validate_session(
            s_aarav["session_id"], s_aarav["session_token"]
        )
        assert validated["lead_id"] == "LEAD_AARAV"

        # Cross-customer token is rejected (403)
        with pytest.raises(HTTPException) as exc_info:
            await session_service.validate_session(
                s_priya["session_id"], s_aarav["session_token"]
            )
        assert exc_info.value.status_code == 403

        # Missing token is rejected (401)
        with pytest.raises(HTTPException) as exc_unauth:
            await session_service.validate_session(s_priya["session_id"], None)
        assert exc_unauth.value.status_code == 401

        # Timeline event recording & memory scoping
        await timeline_service.record_event(
            session_id=s_aarav["session_id"],
            lead_id="LEAD_AARAV",
            channel="chat",
            event_type="customer_message",
            actor="customer",
            content="Looking for 6 seats rafting",
        )
        ctx_priya = await memory_service.assemble_context(
            lead_id="LEAD_PRIYA", session_id=s_priya["session_id"]
        )
        assert ctx_priya["customer"]["name"] == "Priya Nair"
        assert all(
            "Looking for 6 seats rafting" not in e["content"]
            for e in ctx_priya["recent_interactions"]
        )
    finally:
        await mongo.close()
