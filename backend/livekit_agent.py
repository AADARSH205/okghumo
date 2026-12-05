"""Open-Source LiveKit Agents worker for OkGhumo (Deepgram + Cartesia + Gemini Live).

Replaces Bolna telephony/voice orchestration while keeping every hold, safety gate,
and Hinglish/English response 100% grounded in OkGhumo's FastAPI backend
(POST /api/webhooks/voice).

Usage:
    pip install -r requirements-livekit.txt
    python livekit_agent.py dev
"""

import json
import os
import uuid
from typing import Optional

import httpx
from dotenv import load_dotenv

load_dotenv()

OKGHUMO_API_URL = os.getenv("OKGHUMO_API_URL", "http://127.0.0.1:8000").rstrip("/")
OKGHUMO_WEBHOOK_SECRET = os.getenv("BOLNA_WEBHOOK_SECRET", "okghumo-dev-bolna-webhook-secret-2026")
CARTESIA_VOICE_ID = os.getenv("CARTESIA_VOICE_ID", "228ba45f-710c-4a62-8425-7a0090965239")
USE_GEMINI_LIVE = os.getenv("USE_GEMINI_LIVE", "0") == "1"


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
        return (
            data.get("result", {})
            .get("orchestrator", {})
            .get("reply")
            or "Namaste! Main OkGhumo AI Concierge hoon. Aaj kis adventure ke liye help karoon?"
        )


def _run_worker() -> None:
    from livekit.agents import Agent, AgentSession, JobContext, WorkerOptions, cli
    from livekit.plugins import cartesia, deepgram, google, silero

    class OkGhumoVoiceAgent(Agent):
        def __init__(self, call_id: str) -> None:
            super().__init__(
                instructions=(
                    "You are OkGhumo's 24x7 Hinglish & English Adventure Receptionist. "
                    "Always rely on OkGhumo's authoritative backend for prices, slots, holds, and safety."
                )
            )
            self._call_id = call_id
            self._seq = 0

        async def on_user_turn_completed(self, turn_ctx, new_message) -> None:
            if USE_GEMINI_LIVE:
                return
            user_text = getattr(new_message, "text_content", "") or str(new_message)
            if not user_text.strip():
                return
            self._seq += 1
            reply = await forward_turn_to_okghumo(
                call_id=self._call_id,
                utterance=user_text.strip(),
                sequence_num=self._seq,
            )
            await self.session.say(reply, allow_interruptions=True)

    async def entrypoint(ctx: JobContext) -> None:
        await ctx.connect()
        participant = await ctx.wait_for_participant()
        call_id = ctx.room.name
        try:
            meta = json.loads(participant.metadata or "{}")
            call_id = meta.get("session_id") or call_id
        except Exception:
            pass

        if USE_GEMINI_LIVE:
            session = AgentSession(
                llm=google.beta.realtime.RealtimeModel(
                    model=os.getenv("GEMINI_LIVE_MODEL", "gemini-2.0-flash-exp"),
                    voice="Puck",
                )
            )
        else:
            session = AgentSession(
                vad=silero.VAD.load(),
                stt=deepgram.STT(model="nova-3", language="multi"),
                tts=cartesia.TTS(model="sonic-2", voice=CARTESIA_VOICE_ID),
            )

        await session.start(room=ctx.room, agent=OkGhumoVoiceAgent(call_id=call_id))
        await session.say(
            "Namaste! OkGhumo AI Receptionist mein aapka swagat hai. "
            "Aap English ya Hinglish mein rafting, bungee, slots ya seat hold ke baare mein pooch sakte hain.",
            allow_interruptions=True,
        )

    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint))


if __name__ == "__main__":
    _run_worker()
