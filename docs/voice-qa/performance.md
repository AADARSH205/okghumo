# Performance and latency

| ID | Scenario and input | Expected | Actual | Status | Severity | Suggested fix |
| --- | --- | --- | --- | --- | --- | --- |
| P01 | 2,048 in-memory admissions from one test client | Enforce the configured six-per-minute budget and recover after the window | Six admissions passed. The remaining requests were limited, and admission resumed after the clock advanced. | Pass locally | Medium | Verify edge limits with multiple backend workers in staging. |
| P02 | 24 concurrent in-process voice launch requests | Keep admission bounded | Six reached the mocked launch handler and 18 returned HTTP 429. | Pass locally | High | Load-test real staging dependencies within an agreed budget. |
| P03 | 12 overlapping deliveries of one tool ID | Dispatch at most once and return a stable result when available | The orchestrator executed once. Retries returned the stored result or a request-in-progress error. | Pass locally | High | Exercise the same scenario across staging replicas. |
| P04 | Hosted synthetic voice smoke latency | Obtain provider-measured turn latency | Average turn time was 1,944 ms across two availability turns and 1,631 ms across three booking-error turns. | Measured | Medium | Measure on real audio and the signed backend before setting a production performance target. |
| P05 | Simulated booking timeout | Return uncertainty and avoid retrying an action | The injected slow tool returned an error and replay returned that same error without a second call. | Pass locally | Critical | Compare exact latency and error behavior under staging service degradation. |
| P06 | Repeated hosted voice simulation | Collect repeated provider turn metrics | Per-item average turn times ranged from 1,574 to 2,310 ms across 11 measured turns in four synthetic calls. | Measured | Medium | Compare with signed staging calls and a human microphone. |

The burst tests ran in-process. They measure admission and deduplication behavior. The Vapi latency smoke used synthetic speech and a mocked booking tool. [Vapi simulation latency notes](https://docs.vapi.ai/observability/simulations-advanced)
