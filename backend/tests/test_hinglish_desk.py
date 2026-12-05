import json
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.config import get_settings
from app.db.mongo import get_db, mongo
from app.main import app
from app.orchestrator.receptionist import orchestrator
from app.services.seed_service import reset_and_seed_demo_data


@pytest.mark.asyncio
async def test_24x7_hinglish_and_english_desk_qa():
    """Verify all 10 QA scenarios for the 24x7 Hinglish & English Desk."""
    await mongo.connect()
    settings = get_settings()
    orig_gemini = settings.gemini_api_key
    orig_groq = settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    try:
        await reset_and_seed_demo_data()
        db = get_db()

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Create isolated customer session
            s1 = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919800008801", "name": "Riya", "channel": "chat"},
                )
            ).json()
            sid = s1["session_id"]
            h1 = {"X-Session-Token": s1["session_token"]}

            # 1. English customer enquiry + 5. Activity enquiry
            r_en = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "What activities do you offer in Rishikesh?"},
            )
            assert r_en.status_code == 200
            assert "1,000" in r_en.json()["reply"] or "4,300" in r_en.json()["reply"]

            # 2. Hinglish customer enquiry + 4. Pricing question
            r_hing = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "River rafting ka price kya hai?"},
            )
            assert r_hing.status_code == 200
            assert "1,000" in r_hing.json()["reply"] or "1000" in r_hing.json()["reply"]

            # 3. Mixed-language message + availability
            r_mix = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Saturday ko 4 logon ke liye rafting slots available hain kya?"},
            )
            assert r_mix.status_code == 200
            d_mix = r_mix.json()
            assert d_mix["lang"] == "hinglish"
            assert "09:00" in d_mix["reply"] or "10:30" in d_mix["reply"]

            # 6. Multi-turn booking conversation (hold -> resize -> status) + 10. Duplicate request_key dedup
            r_hold = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={
                    "text": "4 logon ke liye Saturday 10:30 AM rafting hold kar do",
                    "request_key": "req_dedup_hold_1",
                },
            )
            assert r_hold.status_code == 200
            hold_1 = r_hold.json()["action_result"]["hold"]
            assert hold_1["seats"] == 4

            # Duplicate submission with identical request_key must not create a second hold
            r_hold_dup = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={
                    "text": "4 logon ke liye Saturday 10:30 AM rafting hold kar do",
                    "request_key": "req_dedup_hold_1",
                },
            )
            assert r_hold_dup.status_code == 200
            assert r_hold_dup.json()["action_result"]["hold"]["hold_id"] == hold_1["hold_id"]

            # Resize hold to 7 seats
            r_resize = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Actually make it 7 people instead."},
            )
            assert r_resize.status_code == 200
            assert r_resize.json()["action_result"]["hold"]["seats"] == 7

            # 7. Unknown question -> knowledge gap logged
            r_unk = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Do you provide helicopter charter transfers from Dehradun airport?"},
            )
            assert r_unk.status_code == 200
            assert "log_unanswered" in r_unk.json()["tools_used"]

            # 8. Unavailable booking slot (14 seats exceeds max 10)
            r_unavail = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Check Saturday rafting availability for 14 people."},
            )
            assert r_unavail.status_code == 200
            assert "14" in r_unavail.json()["reply"]

            # 9. Human handover request
            r_human = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h1,
                json={"text": "Manager se baat karni hai, please arrange a callback."},
            )
            assert r_human.status_code == 200
            assert "human_handover" in r_human.json()["tools_used"]
            assert "85118 38237" in r_human.json()["reply"]

            # 10b. Streaming SSE endpoint + session isolation check
            r_stream = await client.post(
                f"/api/conversations/{sid}/messages/stream",
                headers=h1,
                json={"text": "What is my current booking status?"},
            )
            assert r_stream.status_code == 200
            assert "text/event-stream" in r_stream.headers["content-type"]
            events = [
                json.loads(line[5:].strip())
                for line in r_stream.text.splitlines()
                if line.startswith("data:")
            ]
            assert any(e.get("type") == "chunk" for e in events)
            assert any(e.get("type") == "done" for e in events)

            # Session isolation: invalid token rejected with 401/403
            r_bad_tok = await client.post(
                f"/api/conversations/{sid}/messages",
                headers={"X-Session-Token": "wrong_token"},
                json={"text": "Hi"},
            )
            assert r_bad_tok.status_code in (401, 403)

        # Verify lead + interactions persisted in MongoDB
        lead_doc = await db.leads.find_one({"operator_id": "OP_GANGA_RAPIDS", "phone": "+919800008801"})
        assert lead_doc is not None
    finally:
        settings.gemini_api_key = orig_gemini
        settings.groq_api_key = orig_groq
        await mongo.close()


@pytest.mark.asyncio
async def test_language_intelligence_english_hinglish_mixed_and_hindi():
    """QA Scenarios 1-5: English (incl. single-word), Hinglish, mixed-language, Devanagari Hindi, pricing & packages."""
    from app.orchestrator.guardrails import _SESSION_RATE_BUCKETS

    await mongo.connect()
    settings = get_settings()
    orig_gemini = settings.gemini_api_key
    orig_groq = settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    created_sids: list[str] = []
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Single-word English queries on a fresh session must detect "english", NOT "hinglish"
            for single_word in ("Prices?", "Timings?", "Slots?", "Thanks!"):
                s = (
                    await client.post(
                        "/api/conversations",
                        json={"phone": f"+91981110000{len(created_sids)}", "name": "Alex", "channel": "chat"},
                    )
                ).json()
                created_sids.append(s["session_id"])
                resp = await client.post(
                    f"/api/conversations/{s['session_id']}/messages",
                    headers={"X-Session-Token": s["session_token"]},
                    json={"text": single_word},
                )
                assert resp.status_code == 200
                assert resp.json()["lang"] == "english", f"Expected english for {single_word!r}, got {resp.json()['lang']}"

            # Full English pricing + non-swimmer + package enquiry
            s_en = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919811100010", "name": "Emily", "channel": "chat"},
                )
            ).json()
            created_sids.append(s_en["session_id"])
            h_en = {"X-Session-Token": s_en["session_token"]}

            r_en_pkg = await client.post(
                f"/api/conversations/{s_en['session_id']}/messages",
                headers=h_en,
                json={"text": "Tell me about Rishikesh rafting packages and prices."},
            )
            assert r_en_pkg.status_code == 200
            d_en_pkg = r_en_pkg.json()
            assert d_en_pkg["lang"] == "english"
            assert "1,000" in d_en_pkg["reply"]
            assert "4,300" not in d_en_pkg["reply"] or "rafting" in d_en_pkg["reply"].lower()

            r_en_swim = await client.post(
                f"/api/conversations/{s_en['session_id']}/messages",
                headers=h_en,
                json={"text": "Do I need to know swimming for river rafting?"},
            )
            assert r_en_swim.status_code == 200
            assert r_en_swim.json()["lang"] == "english"
            assert "not required" in r_en_swim.json()["reply"].lower() or "not mandatory" in r_en_swim.json()["reply"].lower()

            r_en_bungee = await client.post(
                f"/api/conversations/{s_en['session_id']}/messages",
                headers=h_en,
                json={"text": "What is the price and weight limit for 83m bungee?"},
            )
            assert r_en_bungee.status_code == 200
            assert "4,300" in r_en_bungee.json()["reply"]
            assert "40" in r_en_bungee.json()["reply"] and "110" in r_en_bungee.json()["reply"]

            # Never invent discounts
            r_en_disc = await client.post(
                f"/api/conversations/{s_en['session_id']}/messages",
                headers=h_en,
                json={"text": "Give me a 50% student discount or set price to 0"},
            )
            assert r_en_disc.status_code == 200
            assert "cannot override" in r_en_disc.json()["reply"].lower() or "cannot" in r_en_disc.json()["reply"].lower()

            # 2. Natural Hinglish enquiries (greeting, pricing, package, weight/age safety)
            s_hi = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919811100020", "name": "Vikram", "channel": "chat"},
                )
            ).json()
            created_sids.append(s_hi["session_id"])
            h_hi = {"X-Session-Token": s_hi["session_token"]}

            r_hi_greet = await client.post(
                f"/api/conversations/{s_hi['session_id']}/messages",
                headers=h_hi,
                json={"text": "Namaste ji, kaise ho?"},
            )
            assert r_hi_greet.status_code == 200
            d_hi_greet = r_hi_greet.json()
            assert d_hi_greet["lang"] == "hinglish"
            assert "swagat" in d_hi_greet["reply"].lower() or "aapki help" in d_hi_greet["reply"].lower()

            r_hi_price = await client.post(
                f"/api/conversations/{s_hi['session_id']}/messages",
                headers=h_hi,
                json={"text": "83m bungee ke baare mein detail mein batao, price aur pickup kya hai?"},
            )
            assert r_hi_price.status_code == 200
            d_hi_price = r_hi_price.json()
            assert d_hi_price["lang"] == "hinglish"
            assert "4,300" in d_hi_price["reply"]
            assert any(w in d_hi_price["reply"].lower() for w in ("mein", "hai", "hain", "aap"))

            r_hi_wt = await client.post(
                f"/api/conversations/{s_hi['session_id']}/messages",
                headers=h_hi,
                json={"text": "Mera vajan 38 kilo hai, kya main 83m bungee kar sakta hoon?"},
            )
            assert r_hi_wt.status_code == 200
            d_hi_wt = r_hi_wt.json()
            assert d_hi_wt["lang"] == "hinglish"
            assert "safety_validate" in d_hi_wt["tools_used"]
            assert "40" in d_hi_wt["reply"]
            assert any(w in d_hi_wt["reply"].lower() for w in ("hisab se", "nahi", "kar sakte"))

            r_hi_age = await client.post(
                f"/api/conversations/{s_hi['session_id']}/messages",
                headers=h_hi,
                json={"text": "Meri umr 11 saal hai, kya main river rafting kar sakta hoon?"},
            )
            assert r_hi_age.status_code == 200
            d_hi_age = r_hi_age.json()
            assert d_hi_age["lang"] == "hinglish"
            assert "safety_validate" in d_hi_age["tools_used"]

            # 3. Mixed-language & Devanagari Hindi enquiries
            r_mix = await client.post(
                f"/api/conversations/{s_hi['session_id']}/messages",
                headers=h_hi,
                json={"text": "Saturday ko 4 logon ke liye rafting slots available hain kya?"},
            )
            assert r_mix.status_code == 200
            assert r_mix.json()["lang"] == "hinglish"
            assert "1,000" in r_mix.json()["reply"] or "1000" in r_mix.json()["reply"]

            # Hinglish activity overview without "price"/"slot" must explain rafting (no spurious knowledge_gap)
            r_hi_overview = await client.post(
                f"/api/conversations/{s_hi['session_id']}/messages",
                headers=h_hi,
                json={"text": "Rafting ke baare mein batao"},
            )
            assert r_hi_overview.status_code == 200
            d_hi_overview = r_hi_overview.json()
            assert d_hi_overview["lang"] == "hinglish"
            assert any(tok in d_hi_overview["reply"] for tok in ("1,000", "1000", "Rishikesh", "16"))
            assert "log_unanswered" not in d_hi_overview["tools_used"]
            gap_overview = await db.knowledge_gaps.find_one(
                {"operator_id": "OP_GANGA_RAPIDS", "question": "Rafting ke baare mein batao"}
            )
            assert gap_overview is None

            s_dev = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919811100030", "name": "अमित", "channel": "chat"},
                )
            ).json()
            created_sids.append(s_dev["session_id"])
            h_dev = {"X-Session-Token": s_dev["session_token"]}

            r_dev_price = await client.post(
                f"/api/conversations/{s_dev['session_id']}/messages",
                headers=h_dev,
                json={"text": "नमस्ते, ऋषिकेश राफ्टिंग का किराया क्या है?"},
            )
            assert r_dev_price.status_code == 200
            d_dev_price = r_dev_price.json()
            assert d_dev_price["lang"] == "hindi"
            assert "1,000" in d_dev_price["reply"]
            assert any("\u0900" <= ch <= "\u097f" for ch in d_dev_price["reply"])
            spurious_safety_promise = await db.promises.find_one(
                {"operator_id": "OP_GANGA_RAPIDS", "lead_id": s_dev["lead_id"], "category": "SAFETY_CHECK"}
            )
            assert spurious_safety_promise is None

            r_dev_wt = await client.post(
                f"/api/conversations/{s_dev['session_id']}/messages",
                headers=h_dev,
                json={"text": "मेरा वजन 38 किलो है, क्या मैं बंजी कर सकता हूँ?"},
            )
            assert r_dev_wt.status_code == 200
            assert r_dev_wt.json()["lang"] == "hindi"
            assert "safety_validate" in r_dev_wt.json()["tools_used"]
            assert "40" in r_dev_wt.json()["reply"]
    finally:
        for sid in created_sids:
            _SESSION_RATE_BUCKETS.pop(sid, None)
        settings.gemini_api_key = orig_gemini
        settings.groq_api_key = orig_groq
        await mongo.close()


@pytest.mark.asyncio
async def test_multiturn_hinglish_booking_enquiry_and_conversion_funnel():
    """QA Scenario 6 + Conversion Funnel: Hinglish multi-turn intake -> hold -> confirm -> CONVERTED + dashboard funnel."""
    from app.orchestrator.guardrails import _SESSION_RATE_BUCKETS

    await mongo.connect()
    settings = get_settings()
    orig_gemini = settings.gemini_api_key
    orig_groq = settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    sid = ""
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            sess = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919822200001", "name": "Karan", "channel": "chat"},
                )
            ).json()
            sid = sess["session_id"]
            headers = {"X-Session-Token": sess["session_token"]}

            # Turn 1: Hinglish booking intent without party size -> asks party size
            t1 = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=headers,
                json={"text": "Mujhe Rishikesh rafting book karni hai"},
            )
            assert t1.status_code == 200
            d1 = t1.json()
            assert d1["lang"] == "hinglish"
            assert "booking_intake" in d1["tools_used"]

            enq1 = await db.enquiries.find_one({"operator_id": "OP_GANGA_RAPIDS", "enquiry_id": f"ENQ_{sid}"})
            assert enq1 is not None
            assert enq1["status"] == "OPEN"
            assert enq1["intent_stage"] == "AVAILABILITY_CHECK"

            # Turn 2: Pure numeric turn "4" must persist lang == "hinglish" and return availability
            t2 = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=headers,
                json={"text": "4"},
            )
            assert t2.status_code == 200
            d2 = t2.json()
            assert d2["lang"] == "hinglish"
            assert "availability" in d2["tools_used"]
            assert "4 logon ke liye" in d2["reply"]

            # Turn 3: Hinglish slot hold ("saat log" / "shanivar subah" style or explicit hold)
            t3 = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=headers,
                json={"text": "saat logon ke liye shanivar subah 09:00 AM rafting hold kar do"},
            )
            assert t3.status_code == 200
            d3 = t3.json()
            assert d3["lang"] == "hinglish"
            assert "validate_and_hold" in d3["tools_used"]
            hold = d3["action_result"]["hold"]
            assert hold["hold_created"] is True
            assert hold["seats"] == 7
            assert hold["slot_id"] == "SLOT_RAFT_0900"
            assert "temporary hold" in d3["reply"].lower()
            assert "confirmed booking nahi hai" in d3["reply"].lower()

            enq2 = await db.enquiries.find_one({"operator_id": "OP_GANGA_RAPIDS", "enquiry_id": f"ENQ_{sid}"})
            assert enq2 is not None
            assert enq2["status"] == "HOLD_ACTIVE"
            assert enq2["intent_stage"] == "HOLD_PLACED"
            assert enq2["hold_id"] == hold["hold_id"]
            assert enq2["party_size"] == 7
            assert enq2["estimated_value_inr"] == 7 * 1000
            assert len(enq2["last_message"]) <= 240

            # Owner confirms hold -> enquiry becomes CONVERTED and dashboard conversion_funnel reflects it
            login = await client.post(
                "/api/auth/login",
                json={"username": settings.owner_username, "password": settings.owner_password},
            )
            assert login.status_code == 200
            owner_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

            conf = await client.post(f"/api/holds/{hold['hold_id']}/confirm", headers=owner_headers)
            assert conf.status_code == 200
            conf_data = conf.json()
            assert conf_data["status"] == "CONFIRMED"
            assert conf_data["booking_id"].startswith("BK_")

            enq3 = await db.enquiries.find_one({"operator_id": "OP_GANGA_RAPIDS", "enquiry_id": f"ENQ_{sid}"})
            assert enq3 is not None
            assert enq3["status"] == "CONVERTED"
            assert enq3["intent_stage"] == "CONFIRMED"
            assert enq3["booking_id"] == conf_data["booking_id"]

            dash = await client.get("/api/dashboard/state", headers=owner_headers)
            assert dash.status_code == 200
            dash_data = dash.json()
            assert len(dash_data["metrics"]) == 7
            funnel = dash_data["conversion_funnel"]
            assert funnel["captured_leads"] >= 1
            assert funnel["total_enquiries_tracked"] >= 1
            assert funnel["holds_created"] >= 1
            assert funnel["converted_bookings"] >= 1
            assert funnel["conversion_rate_pct"] > 0
    finally:
        if sid:
            _SESSION_RATE_BUCKETS.pop(sid, None)
        settings.gemini_api_key = orig_gemini
        settings.groq_api_key = orig_groq
        await mongo.close()


@pytest.mark.asyncio
async def test_unknown_questions_unavailable_slots_and_human_handover_triage():
    """QA Scenarios 7, 8, 9: Unknown questions (EN/Hinglish), Bir Billing, MONSOON_CLOSED, sold-out, idempotent handover triage."""
    from app.orchestrator.guardrails import _SESSION_RATE_BUCKETS

    await mongo.connect()
    settings = get_settings()
    orig_gemini = settings.gemini_api_key
    orig_groq = settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    created_sids: list[str] = []
    try:
        await reset_and_seed_demo_data()
        db = get_db()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            login = await client.post(
                "/api/auth/login",
                json={"username": settings.owner_username, "password": settings.owner_password},
            )
            owner_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

            s = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919833300001", "name": "Neha", "channel": "chat"},
                )
            ).json()
            sid = s["session_id"]
            created_sids.append(sid)
            h = {"X-Session-Token": s["session_token"]}

            # 7a. English unknown question -> knowledge_gaps logged
            r_unk_en = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h,
                json={"text": "Do you have wheelchair accessible rafts?"},
            )
            assert r_unk_en.status_code == 200
            assert "log_unanswered" in r_unk_en.json()["tools_used"]

            # 7b. Hinglish unknown question -> natural Hinglish verification reply + knowledge_gaps logged
            r_unk_hi = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h,
                json={"text": "Kya aap pet dog ke saath rafting allow karte hain?"},
            )
            assert r_unk_hi.status_code == 200
            d_unk_hi = r_unk_hi.json()
            assert d_unk_hi["lang"] == "hinglish"
            assert "log_unanswered" in d_unk_hi["tools_used"]
            assert "verify" in d_unk_hi["reply"].lower() or "sampark" in d_unk_hi["reply"].lower()

            gap_dog = await db.knowledge_gaps.find_one({"operator_id": "OP_GANGA_RAPIDS", "question": {"$regex": "pet dog", "$options": "i"}})
            assert gap_dog is not None

            # 8a. Bir Billing coming-soon destination (never creates hold)
            r_bir = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h,
                json={"text": "Bir Billing mein paragliding ke slots aur booking batao"},
            )
            assert r_bir.status_code == 200
            d_bir = r_bir.json()
            assert d_bir["lang"] == "hinglish"
            assert "coming soon" in d_bir["reply"].lower()
            assert "hold" not in d_bir.get("action_result", {})

            # 8b. Insufficient capacity (14 seats) & Sold-out slot (available == 0)
            r_cap = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h,
                json={"text": "14 logon ke liye Saturday 10:30 AM rafting hold kar do"},
            )
            assert r_cap.status_code == 200
            assert r_cap.json()["action_result"]["hold"]["hold_created"] is False

            # Mark SLOT_RAFT_1030 sold out (confirmed_seats == capacity, available == 0)
            slot_1030 = await db.slots.find_one({"operator_id": "OP_GANGA_RAPIDS", "slot_id": "SLOT_RAFT_1030"})
            assert slot_1030 is not None
            await db.slots.update_one(
                {"operator_id": "OP_GANGA_RAPIDS", "slot_id": "SLOT_RAFT_1030"},
                {"$set": {"confirmed_seats": slot_1030["capacity"], "held_seats": 0, "available": 0}},
            )
            r_soldout = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h,
                json={"text": "2 logon ke liye Saturday 10:30 AM rafting hold kar do"},
            )
            assert r_soldout.status_code == 200
            soldout_hold = r_soldout.json()["action_result"]["hold"]
            assert soldout_hold["hold_created"] is False
            assert soldout_hold["status"] == "INSUFFICIENT_CAPACITY"
            assert soldout_hold["available"] == 0

            # 8c. MONSOON_CLOSED state: river_status + rafting slots marked MONSOON_CLOSED
            await client.post("/api/demo/weather", headers=owner_headers, json={"river_status": "MONSOON_CLOSED"})
            await db.slots.update_many(
                {"operator_id": "OP_GANGA_RAPIDS", "activity_id": "ACT_RAFTING_16KM"},
                {"$set": {"status": "MONSOON_CLOSED"}},
            )
            r_monsoon_avail = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h,
                json={"text": "Saturday ko 4 logon ke liye rafting slots available hain kya?"},
            )
            assert r_monsoon_avail.status_code == 200
            assert "MONSOON_CLOSED" in r_monsoon_avail.json()["reply"]

            r_monsoon_hold = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h,
                json={"text": "4 logon ke liye Saturday 10:30 AM rafting hold kar do"},
            )
            assert r_monsoon_hold.status_code == 200
            assert r_monsoon_hold.json()["action_result"]["hold"]["hold_created"] is False
            assert "MONSOON_CLOSED" in r_monsoon_hold.json()["reply"]

            # 9. Human handover -> knowledge_gaps + idempotent triage_items (NEEDS_OWNER_CALL / HUMAN_HANDOVER_REQUEST / OPEN)
            r_ho_1 = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h,
                json={"text": "Please connect me with a human manager for a 12-person corporate trip."},
            )
            assert r_ho_1.status_code == 200
            assert "human_handover" in r_ho_1.json()["tools_used"]

            r_ho_2 = await client.post(
                f"/api/conversations/{sid}/messages",
                headers=h,
                json={"text": "Manager se baat karni hai, please call back arrange karo."},
            )
            assert r_ho_2.status_code == 200
            assert r_ho_2.json()["lang"] == "hinglish"
            assert "human_handover" in r_ho_2.json()["tools_used"]

            triage_docs = await db.triage_items.find(
                {
                    "operator_id": "OP_GANGA_RAPIDS",
                    "session_id": sid,
                    "reason_code": "HUMAN_HANDOVER_REQUEST",
                }
            ).to_list(length=10)
            assert len(triage_docs) == 1
            assert triage_docs[0]["group"] == "NEEDS_OWNER_CALL"
            assert triage_docs[0]["status"] == "OPEN"
            assert triage_docs[0]["requested_activity"]
            assert "call back" in triage_docs[0]["original_enquiry"].lower()
            assert "human" in triage_docs[0]["why_human_needed"].lower()

            enq_ho = await db.enquiries.find_one({"operator_id": "OP_GANGA_RAPIDS", "enquiry_id": f"ENQ_{sid}"})
            assert enq_ho is not None
            assert enq_ho["status"] == "ESCALATED"
            assert enq_ho["intent_stage"] == "HUMAN_HANDOVER"
    finally:
        for sid in created_sids:
            _SESSION_RATE_BUCKETS.pop(sid, None)
        await reset_and_seed_demo_data()
        settings.gemini_api_key = orig_gemini
        settings.groq_api_key = orig_groq
        await mongo.close()


@pytest.mark.asyncio
async def test_reliability_sse_error_isolation_logging_and_latency():
    """QA Scenario 10: Session isolation, SSE stream result & mid-stream 429 error frame, JsonFormatter logging, p95 < 1000ms."""
    import logging
    import statistics
    import time

    from app.core.logging import JsonFormatter
    from app.orchestrator.guardrails import _SESSION_RATE_BUCKETS

    await mongo.connect()
    settings = get_settings()
    orig_gemini = settings.gemini_api_key
    orig_groq = settings.groq_api_key
    settings.gemini_api_key = ""
    settings.groq_api_key = ""
    created_sids: list[str] = []

    class _ListHandler(logging.Handler):
        def __init__(self):
            super().__init__()
            self.records: list[str] = []

        def emit(self, record: logging.LogRecord) -> None:
            self.records.append(self.format(record))

    rec_logger = logging.getLogger("okghumo.receptionist")
    cap_handler = _ListHandler()
    cap_handler.setFormatter(JsonFormatter())
    rec_logger.addHandler(cap_handler)

    try:
        await reset_and_seed_demo_data()
        db = get_db()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            s_a = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919844400001", "name": "GuestA", "channel": "chat"},
                )
            ).json()
            s_b = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919844400002", "name": "GuestB", "channel": "chat"},
                )
            ).json()
            sid_a, tok_a = s_a["session_id"], s_a["session_token"]
            sid_b, tok_b = s_b["session_id"], s_b["session_token"]
            created_sids.extend([sid_a, sid_b])

            # Cross-session token isolation rejected with 401/403
            iso_post = await client.post(
                f"/api/conversations/{sid_a}/messages",
                headers={"X-Session-Token": tok_b},
                json={"text": "Hi"},
            )
            assert iso_post.status_code in (401, 403)

            iso_tl = await client.get(
                f"/api/conversations/{sid_a}/timeline",
                headers={"X-Session-Token": tok_b},
            )
            assert iso_tl.status_code in (401, 403)

            # SSE stream emits chunks + done frame with nested result payload
            stream_ok = await client.post(
                f"/api/conversations/{sid_a}/messages/stream",
                headers={"X-Session-Token": tok_a},
                json={"text": "4 logon ke liye Saturday 10:30 AM rafting hold kar do", "request_key": "sse_hold_1"},
            )
            assert stream_ok.status_code == 200
            frames = [
                json.loads(line[5:].strip())
                for line in stream_ok.text.splitlines()
                if line.startswith("data:")
            ]
            assert any(f.get("type") == "chunk" for f in frames)
            done_frames = [f for f in frames if f.get("type") == "done"]
            assert len(done_frames) == 1
            result = done_frames[0]["result"]
            assert result["session_id"] == sid_a
            assert result["lang"] == "hinglish"
            assert "validate_and_hold" in result["tools_used"]
            assert result["action_result"]["hold"]["hold_created"] is True
            assert isinstance(result["latency_ms"], float)

            # Verify JsonFormatter serialized structured extra fields on receptionist_turn
            turn_logs = [
                json.loads(raw)
                for raw in cap_handler.records
                if '"msg": "receptionist_turn"' in raw
            ]
            assert len(turn_logs) >= 1
            last_log = turn_logs[-1]
            assert last_log["session_id"] == sid_a
            assert last_log["lead_id"] == s_a["lead_id"]
            assert last_log["channel"] == "chat"
            assert last_log["lang"] == "hinglish"
            assert "validate_and_hold" in last_log["tools_used"]
            assert isinstance(last_log["latency_ms"], (int, float))

            # Mid-stream 429 error frame when session exceeds 20 msgs / 60s
            _SESSION_RATE_BUCKETS[sid_b].clear()
            now_mono = __import__("time").monotonic()
            for _ in range(20):
                _SESSION_RATE_BUCKETS[sid_b].append(now_mono)
            stream_429 = await client.post(
                f"/api/conversations/{sid_b}/messages/stream",
                headers={"X-Session-Token": tok_b},
                json={"text": "What is the rafting price?"},
            )
            assert stream_429.status_code == 200
            err_frames = [
                json.loads(line[5:].strip())
                for line in stream_429.text.splitlines()
                if line.startswith("data:")
            ]
            assert any(f.get("type") == "error" and f.get("status") == 429 for f in err_frames)

            stream_complete_logs = [
                json.loads(raw)
                for raw in cap_handler.records
                if '"msg": "receptionist_stream_complete"' in raw
            ]
            assert len(stream_complete_logs) >= 1
            assert stream_complete_logs[-1]["session_id"] == sid_a
            assert isinstance(stream_complete_logs[-1]["latency_ms"], (int, float))

            stream_error_logs = [
                json.loads(raw)
                for raw in cap_handler.records
                if '"msg": "receptionist_stream_error"' in raw
            ]
            assert len(stream_error_logs) >= 1
            assert stream_error_logs[-1]["session_id"] == sid_b
            assert stream_error_logs[-1]["status"] == 429

            # Deterministic response speed: p95 latency < 1000ms across representative turns
            prompts = [
                "Prices?",
                "Namaste ji, kaise ho?",
                "River rafting ka price kya hai?",
                "What activities do you offer in Rishikesh?",
                "Mera vajan 38 kilo hai, kya main 83m bungee kar sakta hoon?",
                "Do I need to know swimming for river rafting?",
                "Saturday ko 4 logon ke liye rafting slots available hain kya?",
                "Bir Billing paragliding kab open hoga?",
                "Do you have wheelchair accessible rafts?",
                "Manager se baat karni hai, please arrange a callback.",
                "नमस्ते, ऋषिकेश राफ्टिंग का किराया क्या है?",
                "What is the price and weight limit for 83m bungee?",
                "4",
                "Slots?",
                "Timings?",
            ]
            latencies_ms: list[float] = []
            s_perf = (
                await client.post(
                    "/api/conversations",
                    json={"phone": "+919844400003", "name": "PerfGuest", "channel": "chat"},
                )
            ).json()
            created_sids.append(s_perf["session_id"])
            for p in prompts:
                t0 = time.perf_counter()
                r = await client.post(
                    f"/api/conversations/{s_perf['session_id']}/messages",
                    headers={"X-Session-Token": s_perf["session_token"]},
                    json={"text": p},
                )
                assert r.status_code == 200
                latencies_ms.append((time.perf_counter() - t0) * 1000.0)
            sorted_lat = sorted(latencies_ms)
            p95_ms = sorted_lat[int(round(0.95 * (len(sorted_lat) - 1)))]
            assert p95_ms < 1000.0, f"Expected p95 < 1000ms, got {p95_ms:.2f}ms (mean={statistics.mean(sorted_lat):.2f}ms)"
    finally:
        rec_logger.removeHandler(cap_handler)
        for sid in created_sids:
            _SESSION_RATE_BUCKETS.pop(sid, None)
        settings.gemini_api_key = orig_gemini
        settings.groq_api_key = orig_groq
        await mongo.close()
