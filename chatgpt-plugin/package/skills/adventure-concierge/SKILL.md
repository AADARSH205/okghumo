---
name: adventure-concierge
description: Check live adventure departure slots, screen age and weight safety rules, and place or resize 15-minute temporary seat holds across 9 Indian destinations.
---

# Adventure Concierge

Use these tools when the user asks about Indian adventure activities (rafting, bungee jumping, giant swing, zipline, paragliding, safaris, skydiving, or Ganga Aarti), departure capacity, physical weight/age eligibility, or placing a 15-minute temporary hold:

1. `list_destinations` — Call first when the user asks which cities or states are covered.
2. `check_slot_availability` — Call to inspect open seats and per-person INR amounts before holding seats.
3. `evaluate_activity_safety` — Call whenever a participant shares ages or weights in kg to verify platform safety rules before travel.
4. `create_seat_hold` — Call only after confirming the target `slot_id`, `seats`, and `guest_name` with the user. Always state clearly that a hold lasts 15 minutes and is not a confirmed booking.
5. `resize_seat_hold` — Call when the user has an active `hold_id` and wants to change their group size.
