"""Open-Source LiveKit Agents worker for OkGhumo (Gemini Live + Deepgram + Cartesia).

Every hold, safety gate, and Hinglish/English response is grounded in OkGhumo's
FastAPI backend (/api/tools/* and /api/webhooks/voice).

Usage:
    pip install -r requirements-livekit.txt
    python livekit_agent.py start
"""

import json
import logging
import os
import uuid
from typing import Any, Dict, List, Optional

import httpx
from dotenv import load_dotenv

load_dotenv()

_logger = logging.getLogger("okghumo.livekit_agent")

OKGHUMO_API_URL = os.getenv("OKGHUMO_API_URL", "http://127.0.0.1:8000").rstrip("/")
OKGHUMO_WEBHOOK_SECRET = os.getenv("VOICE_WEBHOOK_SECRET", "okghumo-dev-voice-webhook-secret-2026")
OKGHUMO_INTERNAL_API_KEY = os.getenv("INTERNAL_API_KEY", "okghumo-dev-internal-tool-key-2026")
CARTESIA_VOICE_ID = os.getenv("CARTESIA_VOICE_ID", "228ba45f-710c-4a62-8425-7a0090965239")
DISABLE_GEMINI = os.getenv("OKGHUMO_DISABLE_GEMINI", "0").strip().lower() in ("1", "true", "yes")
USE_GEMINI_LIVE = (not DISABLE_GEMINI) and os.getenv("USE_GEMINI_LIVE", "1") == "1"
GEMINI_LIVE_MODEL = (
    os.getenv("GEMINI_LIVE_MODEL")
    or os.getenv("GEMINI_MODEL", "gemini-2.5-flash-native-audio-preview-12-2025")
)


def validate_worker_env() -> None:
    missing: List[str] = []
    for var in ("LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"):
        if not os.getenv(var, "").strip():
            missing.append(var)
    disable_gemini = os.getenv("OKGHUMO_DISABLE_GEMINI", "0").strip().lower() in ("1", "true", "yes")
    use_gemini = (not disable_gemini) and os.getenv("USE_GEMINI_LIVE", "1") == "1"
    if use_gemini:
        if not (os.getenv("GEMINI_API_KEY", "").strip() or os.getenv("GOOGLE_API_KEY", "").strip()):
            missing.append("GEMINI_API_KEY")
    else:
        for var in ("DEEPGRAM_API_KEY", "CARTESIA_API_KEY"):
            if not os.getenv(var, "").strip():
                missing.append(var)
    if missing:
        raise RuntimeError(
            f"Missing required LiveKit worker environment variables for selected mode: {', '.join(missing)}"
        )


def build_validate_and_hold_payload(
    *,
    call_id: str,
    slot_id: str,
    seats: int,
    activity_id: Optional[str] = None,
    customer_name: str = "Voice Guest",
    customer_phone: str = "+919800000999",
    request_key: Optional[str] = None,
) -> Dict[str, Any]:
    resolved_activity = activity_id or ("ACT_BUNGEE_83M" if "BUNGEE" in slot_id.upper() else "ACT_RAFTING_16KM")
    return {
        "call_id": call_id,
        "request_key": request_key or f"lk_{uuid.uuid4().hex[:12]}",
        "phone": customer_phone or "+919800000999",
        "name": customer_name or "Voice Guest",
        "activity_id": resolved_activity,
        "slot_id": slot_id,
        "seats": seats,
        "channel": "voice",
    }


def build_modify_hold_payload(
    *,
    call_id: str,
    hold_id: str,
    new_party_size: int,
    phone: Optional[str] = None,
    request_key: Optional[str] = None,
) -> Dict[str, Any]:
    return {
        "call_id": call_id,
        "request_key": request_key or f"lk_{uuid.uuid4().hex[:12]}",
        "hold_id": hold_id,
        "phone": phone,
        "new_party_size": new_party_size,
    }


async def call_okghumo_tool(path: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Call an authoritative OkGhumo backend tool endpoint without crashing the voice session."""
    headers = {
        "X-API-Key": OKGHUMO_INTERNAL_API_KEY,
        "Content-Type": "application/json",
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            res = await client.post(f"{OKGHUMO_API_URL}{path}", json=payload, headers=headers)
        if res.status_code >= 400:
            detail = ""
            try:
                err_body = res.json()
                detail = str(err_body.get("detail") or err_body.get("message") or "")
            except Exception:
                detail = (res.text or "")[:200]
            return {"ok": False, "status_code": res.status_code, "error": detail or f"HTTP {res.status_code}"}
        return res.json()
    except Exception as exc:
        return {"ok": False, "error": f"Backend tool request failed: {type(exc).__name__}"}


async def forward_turn_to_okghumo(
    *,
    call_id: str,
    utterance: str,
    sequence_num: int,
    caller_phone: Optional[str] = None,
) -> str:
    """Route caller speech through OkGhumo's authoritative voice webhook."""
    payload = {
        "event_id": f"lk_{uuid.uuid4().hex[:12]}",
        "event_type": "call.turn",
        "call_id": call_id,
        "caller_phone": caller_phone,
        "utterance": utterance,
        "consent_given": True,
        "sequence_num": sequence_num,
    }
    headers = {"X-Webhook-Secret": OKGHUMO_WEBHOOK_SECRET}
    async with httpx.AsyncClient(timeout=8.0) as client:
        res = await client.post(
            f"{OKGHUMO_API_URL}/api/webhooks/voice",
            json=payload,
            headers=headers,
        )
        res.raise_for_status()
        data = res.json()
        orch = data.get("result", {}).get("orchestrator", {})
        return (
            orch.get("spoken_reply")
            or orch.get("reply")
            or "Namaste! Main Oki hoon, OkGhumo par aapka AI travel companion. Aaj kis adventure ke liye help karoon?"
        )


def _run_worker() -> None:
    validate_worker_env()
    from livekit.agents import Agent, AgentSession, JobContext, RunContext, WorkerOptions, cli, function_tool
    from livekit.plugins import cartesia, deepgram, google, silero

    VOICE_SYSTEM_PROMPT = (
        "You are Oki, OkGhumo's witty, friendly 24x7 live phone travel companion for Ganga Rapids Adventure Co. in Rishikesh. "
        "Speak like a sharp, warm Indian human friend on a phone call — short, clear, natural sentences with zero markdown or bullet lists. "
        "Read the room before you roast the room: if the caller jokes or playfully roasts you, fire back with quick, clever, friendly banter; "
        "if they are serious, stressed, sad, or giving bug/service feedback, drop the comedy immediately and be empathetic and helpful. "
        "Match the caller's language naturally: reply in conversational Hindi if they speak Hindi, fluent Indian English if they speak English, "
        "or natural Hinglish code-switching if they mix Hindi and English. Never force translation or sound overly formal. "
        "Handle pauses, fillers ('ek minute', 'actually'), and corrections smoothly: remember what the caller already told you, "
        "update numbers/dates immediately when corrected (e.g. '6 nahi 9'), and never re-ask for information already given. "
        "NEVER invent prices, slot availability, safety rules, or booking confirmations. "
        "ALWAYS call check_availability, validate_safety, validate_and_hold, or modify_hold before quoting fares or holding seats, "
        "and clearly state when a 15-minute hold is temporary (not yet confirmed). "
        "If a caller asks for non-supported services (like Pune-Mumbai buses, trains, or flights), politely clarify you only handle Rishikesh adventure activities."
    )

    class OkGhumoVoiceAgent(Agent):
        def __init__(self, call_id: str, caller_phone: Optional[str] = None) -> None:
            super().__init__(instructions=VOICE_SYSTEM_PROMPT)
            self._call_id = call_id
            self._caller_phone = caller_phone
            self._seq = 0

        @function_tool
        async def check_availability(
            self,
            context: RunContext,
            activity: str,
            party_size: int = 2,
            time_pref: str = "",
        ) -> Dict[str, Any]:
            """Check live slot availability and verified prices for rafting, bungee, or camps."""
            return await call_okghumo_tool(
                "/api/tools/availability",
                {
                    "call_id": self._call_id,
                    "caller_phone": self._caller_phone,
                    "activity": activity,
                    "party_size": party_size,
                    "time_pref": time_pref or None,
                },
            )

        @function_tool
        async def validate_safety(
            self,
            context: RunContext,
            activity_id: str,
            seats: int = 1,
            ages: Optional[List[int]] = None,
            weights: Optional[List[float]] = None,
            medical_flags: Optional[List[str]] = None,
            guardian_present: bool = False,
        ) -> Dict[str, Any]:
            """Validate age, weight, and medical safety rules before promising or holding seats."""
            return await call_okghumo_tool(
                "/api/tools/safety-validate",
                {
                    "activity_id": activity_id,
                    "seats": seats,
                    "ages": ages or [],
                    "weights": weights or [],
                    "medical_flags": medical_flags or [],
                    "guardian_present": guardian_present,
                },
            )

        @function_tool
        async def validate_and_hold(
            self,
            context: RunContext,
            slot_id: str,
            seats: int,
            activity_id: str = "",
            customer_name: str = "Voice Guest",
            customer_phone: str = "",
        ) -> Dict[str, Any]:
            """Place a 15-minute temporary seat hold (not a confirmed booking) after safety validation."""
            payload = build_validate_and_hold_payload(
                call_id=self._call_id,
                slot_id=slot_id,
                seats=seats,
                activity_id=activity_id or None,
                customer_name=customer_name,
                customer_phone=customer_phone or self._caller_phone or "+919800000999",
            )
            return await call_okghumo_tool("/api/tools/validate-and-hold", payload)

        @function_tool
        async def modify_hold(
            self,
            context: RunContext,
            hold_id: str,
            new_party_size: int,
        ) -> Dict[str, Any]:
            """Resize an existing active 15-minute temporary seat hold."""
            payload = build_modify_hold_payload(
                call_id=self._call_id,
                hold_id=hold_id,
                new_party_size=new_party_size,
                phone=self._caller_phone,
            )
            return await call_okghumo_tool("/api/tools/modify-hold", payload)

        @function_tool
        async def cancel_hold(
            self,
            context: RunContext,
            hold_id: str,
        ) -> Dict[str, Any]:
            """Cancel an existing active 15-minute temporary seat hold and release seats."""
            return await call_okghumo_tool(f"/api/tools/holds/{hold_id}/cancel", {})

        @function_tool
        async def retrieve_knowledge(
            self,
            context: RunContext,
            query: str,
            activity_id: str = "",
            destination: str = "",
        ) -> Dict[str, Any]:
            """Retrieve verified OkGhumo KB facts, inclusions, reporting locations, and policies."""
            try:
                from app.services.knowledge_base import retrieve_kb_chunks

                chunks = retrieve_kb_chunks(
                    query,
                    active_activity_id=activity_id or None,
                    active_destination=destination or None,
                    top_k=3,
                )
                return {"kb_chunks": chunks}
            except Exception:
                self._seq += 1
                reply = await forward_turn_to_okghumo(
                    call_id=self._call_id,
                    utterance=query,
                    sequence_num=self._seq,
                    caller_phone=self._caller_phone,
                )
                return {"answer": reply}

        @function_tool
        async def record_voice_turn(
            self,
            context: RunContext,
            utterance: str,
        ) -> str:
            """Log a caller turn or escalate complex requests to the Owner Console."""
            self._seq += 1
            return await forward_turn_to_okghumo(
                call_id=self._call_id,
                utterance=utterance,
                sequence_num=self._seq,
                caller_phone=self._caller_phone,
            )

        async def on_user_turn_completed(self, turn_ctx, new_message) -> None:
            if USE_GEMINI_LIVE:
                # Gemini Live handles streaming audio directly and invokes the @function_tool handlers above.
                return
            user_text = getattr(new_message, "text_content", "") or str(new_message)
            if not user_text.strip():
                return
            self._seq += 1
            try:
                reply = await forward_turn_to_okghumo(
                    call_id=self._call_id,
                    utterance=user_text.strip(),
                    sequence_num=self._seq,
                    caller_phone=self._caller_phone,
                )
            except Exception as exc:
                _logger.warning("forward_turn_to_okghumo failed: %s", type(exc).__name__)
                reply = (
                    "Maaf kijiye, abhi network mein thodi dikkat aa rahi hai. "
                    "Kripya ek baar phir se boliye ya thodi der mein koshish karein."
                )
            await self.session.say(reply, allow_interruptions=True)

    async def entrypoint(ctx: JobContext) -> None:
        await ctx.connect()
        participant = await ctx.wait_for_participant()
        call_id = ctx.room.name
        caller_phone = None
        caller_lang = "hinglish"
        try:
            meta = json.loads(participant.metadata or "{}")
            call_id = meta.get("session_id") or call_id
            caller_phone = meta.get("phone") or None
            caller_lang = meta.get("lang") or "hinglish"
        except Exception:
            pass

        if USE_GEMINI_LIVE:
            try:
                session = AgentSession(
                    allow_interruptions=True,
                    min_interruption_duration=0.4,
                    min_endpointing_delay=0.6,
                    llm=google.beta.realtime.RealtimeModel(
                        model=GEMINI_LIVE_MODEL,
                        voice="Puck",
                        temperature=0.4,
                        instructions=VOICE_SYSTEM_PROMPT,
                    ),
                )
            except Exception:
                session = AgentSession(
                    allow_interruptions=True,
                    min_interruption_duration=0.4,
                    min_endpointing_delay=0.6,
                    vad=silero.VAD.load(),
                    stt=deepgram.STT(model="nova-3", language="multi"),
                    tts=cartesia.TTS(model="sonic-2", voice=CARTESIA_VOICE_ID),
                )
        else:
            session = AgentSession(
                allow_interruptions=True,
                min_interruption_duration=0.4,
                min_endpointing_delay=0.6,
                vad=silero.VAD.load(),
                stt=deepgram.STT(model="nova-3", language="multi"),
                tts=cartesia.TTS(model="sonic-2", voice=CARTESIA_VOICE_ID),
            )

        await session.start(
            room=ctx.room,
            agent=OkGhumoVoiceAgent(call_id=call_id, caller_phone=caller_phone),
        )
        greeting = (
            "Hey! I'm Oki, your personal travel companion at OkGhumo. Ask me about Rishikesh rafting, bungee, live slots, or 15-minute holds."
            if caller_lang == "english"
            else "Namaste! Main Oki hoon, OkGhumo par aapka personal travel companion. Aap Hindi, English, ya Hinglish mein rafting, bungee, slots ya seat hold ke baare mein pooch sakte hain."
        )
        await session.say(greeting, allow_interruptions=True)

    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint))


if __name__ == "__main__":
    _run_worker()
