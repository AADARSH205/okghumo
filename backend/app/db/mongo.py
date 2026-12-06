from typing import Awaitable, Callable, Optional, TypeVar

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorClientSession, AsyncIOMotorDatabase
from pymongo import ASCENDING, DESCENDING, IndexModel

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger("okghumo.db")
T = TypeVar("T")


class MongoManager:
    client: Optional[AsyncIOMotorClient] = None
    db: Optional[AsyncIOMotorDatabase] = None
    last_error: Optional[str] = None

    async def connect(self) -> AsyncIOMotorDatabase:
        settings = get_settings()
        if self.client is None:
            client_kwargs: dict = {
                "serverSelectionTimeoutMS": 10000,
                "connectTimeoutMS": 10000,
                "uuidRepresentation": "standard",
            }
            if settings.mongo_uri.startswith("mongodb+srv://") or "tls=true" in settings.mongo_uri.lower():
                try:
                    import certifi

                    client_kwargs["tlsCAFile"] = certifi.where()
                except Exception:
                    pass
            client = AsyncIOMotorClient(settings.mongo_uri, **client_kwargs)
            try:
                await client.admin.command("ping")
                self.client = client
                self.db = self.client[settings.mongo_db_name]
                await self.ensure_indexes()
                self.last_error = None
                logger.info("Connected to MongoDB replica set and verified indexes")
            except Exception as exc:
                client.close()
                self.client = None
                self.db = None
                self.last_error = type(exc).__name__ + ": " + str(exc).split("@")[-1][:180]
                raise
        return self.db

    async def close(self) -> None:
        if self.client is not None:
            self.client.close()
            self.client = None
            self.db = None

    async def ping(self) -> bool:
        if self.client is None:
            try:
                db = await self.connect()
                if not get_settings().is_production and await db.operators.count_documents({}) == 0:
                    from app.services.seed_service import reset_and_seed_demo_data

                    await reset_and_seed_demo_data()
            except Exception as exc:
                self.last_error = type(exc).__name__ + ": " + str(exc).split("@")[-1][:180]
                return False
        try:
            await self.client.admin.command("ping")
            return True
        except Exception as exc:
            self.last_error = type(exc).__name__ + ": " + str(exc).split("@")[-1][:180]
            return False

    async def ensure_indexes(self) -> None:
        assert self.db is not None
        db = self.db

        await db.operators.create_indexes([
            IndexModel([("operator_id", ASCENDING)], unique=True),
        ])
        await db.activities.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("activity_id", ASCENDING)], unique=True),
        ])
        await db.slots.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("slot_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("activity_id", ASCENDING), ("starts_at", ASCENDING)]),
        ])
        await db.leads.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("lead_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("phone", ASCENDING)], unique=True),
        ])
        await db.enquiries.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("enquiry_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("lead_id", ASCENDING), ("updated_at", DESCENDING)]),
        ])
        await db.holds.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("hold_id", ASCENDING)], unique=True),
            IndexModel([("call_id", ASCENDING), ("request_key", ASCENDING)]),
            IndexModel(
                [("operator_id", ASCENDING), ("lead_id", ASCENDING), ("slot_id", ASCENDING)],
                unique=True,
                partialFilterExpression={"status": "ACTIVE"},
            ),
            IndexModel([("slot_id", ASCENDING), ("status", ASCENDING), ("expires_at", ASCENDING)]),
        ])
        await db.bookings.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("booking_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("slot_id", ASCENDING), ("status", ASCENDING)]),
        ])
        await db.customer_sessions.create_indexes([
            IndexModel([("session_id", ASCENDING)], unique=True),
            IndexModel([("token_hash", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("lead_id", ASCENDING)]),
        ])
        await db.interactions.create_indexes([
            IndexModel([("event_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("lead_id", ASCENDING), ("created_at", ASCENDING)]),
            IndexModel([("session_id", ASCENDING), ("created_at", ASCENDING)]),
        ])
        await db.tool_requests.create_indexes([
            IndexModel([("call_id", ASCENDING), ("request_key", ASCENDING)], unique=True),
        ])
        await db.tool_calls.create_indexes([
            IndexModel([("tool_call_id", ASCENDING)], unique=True),
            IndexModel([("call_id", ASCENDING), ("created_at", ASCENDING)]),
        ])
        await db.triage_items.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("triage_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("group", ASCENDING), ("status", ASCENDING)]),
        ])
        await db.safety_screenings.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("screening_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("lead_id", ASCENDING), ("created_at", DESCENDING)]),
        ])
        await db.knowledge_gaps.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("gap_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("status", ASCENDING)]),
        ])
        await db.operator_faqs.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("faq_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("status", ASCENDING)]),
        ])
        await db.claim_evidence.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("claim_id", ASCENDING)], unique=True),
            IndexModel([("conversation_id", ASCENDING), ("created_at", ASCENDING)]),
        ])
        await db.owner_actions.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("action_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("created_at", DESCENDING)]),
        ])
        await db.reschedule_jobs.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("job_id", ASCENDING)], unique=True),
        ])
        await db.voice_events.create_indexes([
            IndexModel([("call_id", ASCENDING), ("event_id", ASCENDING)], unique=True),
        ])
        await db.whatsapp_events.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("message_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("from_phone", ASCENDING), ("created_at", DESCENDING)]),
        ])
        await db.support_chats.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("chat_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("archived_at", ASCENDING), ("last_message_at", DESCENDING)]),
        ])
        await db.support_messages.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("message_id", ASCENDING)], unique=True),
            IndexModel([("chat_id", ASCENDING), ("created_at", ASCENDING)]),
            IndexModel([("operator_id", ASCENDING), ("chat_id", ASCENDING), ("created_at", DESCENDING)]),
            IndexModel([("operator_id", ASCENDING), ("chat_id", ASCENDING), ("client_msg_id", ASCENDING)]),
        ])
        await db.trip_passes.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("pass_token", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("booking_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("lead_id", ASCENDING)]),
        ])
        await db.rescue_cases.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("rescue_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("source_slot_id", ASCENDING), ("booking_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("status", ASCENDING)]),
        ])
        await db.promises.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("promise_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("dedupe_key", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("status", ASCENDING), ("category", ASCENDING)]),
        ])
        await db.verified_rules.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("rule_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("status", ASCENDING), ("activity_scope", ASCENDING)]),
        ])
        await db.group_passports.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("passport_token", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("booking_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("lead_id", ASCENDING)]),
        ])
        await db.passport_participants.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("participant_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("booking_id", ASCENDING), ("slot_index", ASCENDING)], unique=True),
        ])
        await db.voice_calls.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("call_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("vapi_call_id", ASCENDING)], unique=True,
                       partialFilterExpression={"vapi_call_id": {"$type": "string"}}),
            IndexModel(
                [("operator_id", ASCENDING), ("launch_hash", ASCENDING)],
                partialFilterExpression={"launch_hash": {"$type": "string"}},
            ),
            IndexModel([("operator_id", ASCENDING), ("phone", ASCENDING), ("created_at", DESCENDING)]),
        ])
        await db.expenses.create_indexes([
            IndexModel([("operator_id", ASCENDING), ("expense_id", ASCENDING)], unique=True),
            IndexModel([("operator_id", ASCENDING), ("expense_date", DESCENDING)]),
            IndexModel([("operator_id", ASCENDING), ("activity_id", ASCENDING)]),
        ])


mongo = MongoManager()


def get_db() -> AsyncIOMotorDatabase:
    if mongo.db is None:
        raise RuntimeError("Database is not initialized")
    return mongo.db


async def run_transaction(fn: Callable[[AsyncIOMotorClientSession], Awaitable[T]]) -> T:
    if mongo.client is None:
        raise RuntimeError("Database client is not initialized")
    import asyncio
    from pymongo.errors import OperationFailure

    async with await mongo.client.start_session() as session:
        for attempt in range(6):
            try:
                async with session.start_transaction():
                    return await fn(session)
            except OperationFailure as exc:
                if exc.has_error_label("TransientTransactionError") and attempt < 5:
                    await asyncio.sleep(0.02 * (attempt + 1))
                    continue
                raise
