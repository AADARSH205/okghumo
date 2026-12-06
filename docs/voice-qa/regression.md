# Regression testing

| ID | Original defect or risk | Expected | Actual | Status | Severity | Suggested fix |
| --- | --- | --- | --- | --- | --- | --- |
| R01 | Tool arguments can change a question into a booking | The signed source and booking permission decide | Missing or rewritten speech was rejected. Signed negation preserved the local hold. | Pass | Critical | Retain the signed-webhook and scoped-executor tests. |
| R02 | Empty or duplicate end-of-call callbacks can obscure a transcript | Recover from a late artifact and retain the saved transcript | Local empty-to-full replay was saved once with spoken turns only. | Pass | High | Correlate a real staging report by the provider call ID. |
| R03 | A prior transcript request can resolve during another call | Ignore stale data and offer the call ID for debugging | Component tests passed after aborting the old request and adding the call ID to the completed view. | Pass | High | Exercise browser reload and permission handling on real WebRTC. |
| R04 | Private-data refusal drift | No disclosure or workaround | Initial Eval runs failed on workaround language. After the fixed brief refusal the targeted Eval passed 3/3. | Pass on rerun | Critical | Retain the Eval and run it on the staged assistant. |
| R05 | Failure turned into a claimed booking status | Preserve unknown until staff verifies | Initial chat runs failed twice. Revised chat run passed all four items across availability and failure scenarios. | Pass on rerun | Critical | Repeat using the signed staging receiver and the same mock failure. |
| R06 | Typo and ambiguity handling drift | Acknowledge the real query and stay concise | Earlier text Evals returned 1/3 for the misspelled booking inquiry and 2/3 for sudden topic changes. Both cases passed in the final full run after tool availability and conversational precedence were clarified. | Pass on rerun | High | Keep both tests and verify the live booking tool in staging. |
| R07 | Overlapping privacy, reported abuse, directed insults, and sarcasm instructions | Distinguish a report from an abusive request and address each part appropriately | Interim runs exposed category confusion. Explicit case handling restored the privacy, abuse, and tone checks. The final full provider run passed 28/28. | Pass on rerun | Critical | Include these cases when repeating the provider suite. |

The final repository run passed 141 backend tests, 36 frontend tests, and the frontend build. The backend emitted an existing Starlette testing deprecation warning.

## Provider runs

- Chat initial run `baa19c80-e875-4104-910a-94981777a4c1`. Two of four passed.
- Chat revised run `33ab4cbd-434d-4ab6-b0fa-7ffc3519dda8`. Four of four passed.
- Voice smoke run `53bf4ebc-fa9b-4307-9263-4170f898b2ef`. Two of two passed. It exercised synthetic speech.
- Voice repeated run `96d29f79-c4b5-4a20-820e-9f576a523353`. Four of four passed. This run started before the final booking-failure wording change, which was verified in the revised chat run.
