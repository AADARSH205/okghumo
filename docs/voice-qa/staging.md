# Staging microphone acceptance

Use the separate Vapi staging assistant and a disposable booking database seeded with demo inventory. The staging site runs on the test machine. Its temporary public endpoint accepts only signed Vapi callbacks. The production site and assistant are outside this test.

1. Select a custom test guest, leave the phone field blank, and consent to voice processing and transcript storage.
2. Start a call and allow microphone access. Confirm the greeting is audible.
3. While Oki is speaking, say “Wait, what Saturday times are available for 16-kilometer Shivpuri rafting for two people? I’m only checking availability.” Confirm the greeting stops and Oki responds to the question.
4. With the original demo inventory, the verified times for two are 9:00 AM, 10:30 AM, 1:00 PM, and 4:30 PM IST. The 3:00 PM departure has one seat. Compare with staging inventory if it changes.
5. End the call, load the saved transcript, and check that it contains both the request and Oki’s response. Copy the Vapi call ID shown in the panel so the callback and database record can be matched directly.

The automated signed callback probe checked read-only availability, persisted a synthetic end-of-call report, and retrieved it over the authenticated staging transcript route. The person running the microphone check still needs to verify audio, interruption, and the transcript of their call.
