import os
import time
import uuid
from typing import Any, Dict, Generator, List, Tuple

import gradio as gr
import httpx

BACKEND_API_URL = os.getenv("OKGHUMO_API_URL", "http://127.0.0.1:8000").rstrip("/")
WHATSAPP_NUMBER = os.getenv("WHATSAPP_BUSINESS_NUMBER", "918511838237")

OFFLINE_CATALOG_NOTES = {
    "rishikesh": (
        "**Rishikesh (160 Experiences):** 12 KM Rafting ₹600 · 16 KM Shivpuri Rafting ₹1,000 (With Video ₹1,250 · "
        "Dronecraft ₹1,590) · 24 KM ₹1,500 · 36 KM ₹3,500 · Jumpin Heights 83m OG Bungee ₹4,300 · "
        "Splash Bungy 109m ₹3,500 · Himalayan Bungee 117m ₹4,600 & 113m Giant Swing ₹1,700 · "
        "Maa Ganga 219m Bungee ₹5,800 · Thrill Factory 54m ₹2,000 · 800m Zipline Over Ganga ₹1,900 · "
        "Paramotoring ₹2,799 · Aerial Yoga ₹1,000 · Front Row Ganga Aarti ₹500."
    ),
    "mussoorie": (
        "**Mussoorie & Kanatal (34 Experiences):** Skywing Paragliding Short Fly ₹1,500 & High Fly ₹3,500 · "
        "60m Bungee Jump ₹3,000 · HighFly Park 105ft Swing ₹1,500 & 600m Zipline ₹1,500 · Kanatal Outdoors Combos ₹1,500–₹2,700."
    ),
    "jaipur": (
        "**Jaipur, Ranthambore & Jawai (32 Experiences):** Private Full-Day Jaipur Heritage Tour ₹3,000 · "
        "Jhalana Leopard Safari ₹1,500 · Ranthambore Safari ₹1,700–₹2,500 · Jawai Leopard Safari ₹4,000 · "
        "Hathi Gaon Elephant Feeding ₹3,000 · Hot Air Balloon ₹17,000."
    ),
    "tehri": (
        "**Tehri Lake (12 Water Sports):** Paragliding ₹4,000 · Flyboard ₹3,500 · Parasailing ₹2,500 · "
        "Silver Combo (Jet Ski + Speed Boat + Banana/Bumper) ₹1,600 · Jet Ski ₹500 · Motor Boat ₹300."
    ),
    "mount abu": (
        "**Mount Abu Skydiving:** Tandem Skydive (~10,000 ft) + Handcam Video ₹35,399 · Outside Cameraman ₹47,199 "
        "(Min age 12 yrs, max weight 113 kg)."
    ),
    "goa": (
        "**Goa, Manali, Jim Corbett & Bir Billing:** Goa Indya Bungy 61m ₹3,250 & Jumpin Heights Mayem Lake 60m ₹4,500 · "
        "Manali 65m Freestyle Bungee ₹3,500 · Jim Corbett 147m Bungy ₹5,800 · Bir Billing (Coming Soon)."
    ),
}

QUICK_EXAMPLES = [
    "Check Saturday 16km Shivpuri rafting availability for 4 people",
    "Hold 4 seats for Sat 10:30 AM rafting",
    "Can I book 83m bungee? My weight is 38 kg.",
    "What experiences and prices are in Jaipur, Ranthambore, and Jawai?",
    "What is the price and weight limit for skydiving in Mount Abu?",
]


def _local_fallback_reply(message: str, destination: str, party_size: int, weight_kg: float) -> str:
    t = message.lower()
    if weight_kg and weight_kg < 40 and ("bungee" in t or "bungy" in t):
        return (
            f"Safety Gate (**BLOCKED**): Weight {weight_kg:.0f} kg is below the strict **40 kg** minimum for "
            "83 Meters OG Bungee (₹4,300). You can safely book **Himalayan Giant Swing 113M** (₹1,700 with video, 35 kg min) instead!"
        )
    for key, summary in OFFLINE_CATALOG_NOTES.items():
        if key in t or key in destination.lower():
            return f"{summary}\n\n*Pay only 10% online to reserve, or connect the FastAPI backend on `{BACKEND_API_URL}` for live MongoDB 15-min holds.*"
    return (
        f"Across our 9 destinations (252 experiences), for **{party_size} guests** in **{destination}**:\n"
        f"{OFFLINE_CATALOG_NOTES['rishikesh']}\n\n"
        f"Need instant WhatsApp support? Message `+{WHATSAPP_NUMBER}`."
    )


def call_okghumo_backend(
    message: str,
    session_state: Dict[str, Any],
    guest_name: str,
    guest_phone: str,
    destination: str,
    party_size: int,
    weight_kg: float,
) -> Tuple[str, Dict[str, Any]]:
    enriched = message.strip()
    if weight_kg and weight_kg > 0 and "kg" not in enriched.lower():
        enriched = f"{enriched} (participant weight {weight_kg:.0f} kg, group of {int(party_size)})"

    try:
        with httpx.Client(timeout=5.0) as client:
            chat_id = session_state.get("chat_id")
            chat_token = session_state.get("chat_token")
            if not chat_id or not chat_token:
                init_resp = client.post(
                    f"{BACKEND_API_URL}/api/support_chat",
                    json={
                        "customer_name": guest_name or "Gradio Explorer",
                        "customer_phone": guest_phone or f"+9198{uuid.uuid4().hex[:8]}",
                    },
                )
                init_resp.raise_for_status()
                init_data = init_resp.json()
                chat_id = init_data["id"]
                chat_token = init_data["chat_token"]
                session_state = {"chat_id": chat_id, "chat_token": chat_token}

            msg_resp = client.post(
                f"{BACKEND_API_URL}/api/support_chat/{chat_id}/messages",
                headers={"X-Chat-Token": chat_token},
                json={"content": enriched, "client_msg_id": f"gr_{uuid.uuid4().hex[:10]}"},
            )
            msg_resp.raise_for_status()
            payload = msg_resp.json()
            assistant_msg = payload.get("assistant_message") or {}
            reply_text = assistant_msg.get("content") or "Operator notified in Saturday Command Center."
            tools = assistant_msg.get("tools_used") or []
            if tools:
                reply_text += f"\n\n`Tools verified: {', '.join(tools)}`"
            return reply_text, session_state
    except Exception:
        return _local_fallback_reply(message, destination, int(party_size), float(weight_kg or 0)), session_state


def build_demo() -> gr.Blocks:
    custom_css = """
    .okg-header { background: #1d2430; color: #f4efe6; padding: 18px 22px; border-radius: 16px; margin-bottom: 12px; }
    .okg-header h1 { color: #f4efe6 !important; margin: 0 0 4px 0; font-size: 24px; }
    .okg-header p { color: #cfc8bb !important; margin: 0; font-size: 14px; }
    """
    with gr.Blocks(css=custom_css, title="OkGhumo × Bucketlistt AI Concierge") as demo:
        session_state = gr.State({})

        gr.HTML(
            """
            <div class="okg-header">
              <h1>OkGhumo × Bucketlistt — 24×7 AI Adventure Concierge</h1>
              <p>9 Destinations · 252 Verified Experiences · Live 15-Minute Seat Holds · Server-Verified Safety Screening · WhatsApp +91 85118 38237</p>
            </div>
            """
        )

        with gr.Row():
            with gr.Column(scale=1):
                guest_name = gr.Textbox(label="Guest Name", value="Explorer Guest")
                guest_phone = gr.Textbox(label="Phone / WhatsApp", value="+919800000333")
                destination = gr.Dropdown(
                    choices=[
                        "Rishikesh",
                        "Mussoorie",
                        "Jaipur",
                        "Tehri",
                        "Jim Corbett",
                        "Goa",
                        "Manali",
                        "Mount Abu",
                        "Bir Billing",
                    ],
                    value="Rishikesh",
                    label="Destination Filter",
                )
                party_size = gr.Slider(minimum=1, maximum=15, value=4, step=1, label="Group Size")
                weight_kg = gr.Number(value=0, minimum=0, maximum=160, label="Optional Jumper Weight (kg, 0 = skip)")
                gr.Markdown(
                    f"**Direct WhatsApp Desk:** [Open Chat (+{WHATSAPP_NUMBER})](https://wa.me/{WHATSAPP_NUMBER})"
                )

            with gr.Column(scale=2):
                chatbot = gr.Chatbot(
                    value=[
                        {
                            "role": "assistant",
                            "content": (
                                "Namaste! Ask me for live Saturday departure slots, exact Bucketlistt prices across all "
                                "9 cities, weight/age safety checks, or 15-minute provisional holds."
                            ),
                        }
                    ],
                    height=460,
                    sanitize_html=True,
                    render_markdown=True,
                    label="OkGhumo Grounded AI Concierge",
                )
                msg = gr.Textbox(
                    placeholder="e.g. Hold 4 seats for Sat 10:30 AM 16km rafting, or check Mount Abu skydive price...",
                    label="Your Message",
                )
                with gr.Row():
                    send_btn = gr.Button("Send Message", variant="primary")
                    clear_btn = gr.Button("New Session", variant="secondary")

                gr.Examples(
                    examples=[[q] for q in QUICK_EXAMPLES],
                    inputs=[msg],
                    label="Quick Adventure Prompts",
                )

        def user_step(user_message: str, history: List[Dict[str, str]]):
            clean = (user_message or "").strip()
            if not clean:
                return "", history
            return "", list(history or []) + [{"role": "user", "content": clean}]

        def bot_step(
            history: List[Dict[str, str]],
            state: Dict[str, Any],
            name_val: str,
            phone_val: str,
            dest_val: str,
            size_val: int,
            weight_val: float,
        ) -> Generator[Tuple[List[Dict[str, str]], Dict[str, Any]], None, None]:
            if not history or history[-1]["role"] != "user":
                yield history, state
                return
            last_user = history[-1]["content"]
            full_reply, new_state = call_okghumo_backend(
                last_user, state, name_val, phone_val, dest_val, int(size_val), float(weight_val or 0)
            )
            updated = list(history) + [{"role": "assistant", "content": ""}]
            words = full_reply.split(" ")
            acc = []
            for idx, w in enumerate(words):
                acc.append(w)
                if idx % 3 == 0 or idx == len(words) - 1:
                    updated[-1]["content"] = " ".join(acc)
                    time.sleep(0.015)
                    yield updated, new_state

        msg.submit(user_step, [msg, chatbot], [msg, chatbot], queue=False).then(
            bot_step,
            [chatbot, session_state, guest_name, guest_phone, destination, party_size, weight_kg],
            [chatbot, session_state],
        )
        send_btn.click(user_step, [msg, chatbot], [msg, chatbot], queue=False).then(
            bot_step,
            [chatbot, session_state, guest_name, guest_phone, destination, party_size, weight_kg],
            [chatbot, session_state],
        )
        clear_btn.click(
            lambda: (
                [
                    {
                        "role": "assistant",
                        "content": "Fresh session ready! Ask about any of our 9 destinations or Saturday slots.",
                    }
                ],
                {},
            ),
            None,
            [chatbot, session_state],
            queue=False,
        )

    return demo


if __name__ == "__main__":
    app = build_demo()
    # Keep on loopback by default per hugging-face-gradio security guidance
    app.launch(
        server_name=os.getenv("GRADIO_SERVER_NAME", "127.0.0.1"),
        server_port=int(os.getenv("GRADIO_SERVER_PORT", "7860")),
    )
