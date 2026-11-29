# QA-04 Availability and recoverability - normal (outbox + worker)

Run: 2026-11-29T23:47:03.601Z  
Overall: **PASS**

## Method
- Mode: normal (outbox + worker). Real API over HTTP (docker compose stack); worker with the ADR-009 retry delays.
- Part A: fake-email in FAIL mode (503) for 5 min; 100 scripted queue actions (join, call-next, start, complete, cancel, my-ticket) spread over the first 90% of the outage; the last cycle leaves both counters with a CALLED ticket so 2 alerts stay eligible; then the provider is switched back on and every alert's outcome is read from the outbox.
- Part B: 10 trials; call-next is acknowledged (200), then the API's Node process is killed with SIGKILL inside the container (a real crash; docker kill would count as a manual stop); recovery = time until /health answers 200; the ticket and its outbox row are then checked in the database and the student's old session cookie is reused.

## Results
| Metric | Target | Measured | Result |
|---|---|---|---|
| A: queue actions failed during 5-min email outage | 0 of 100 | 0 of 100 | PASS |
| A: p95 latency of queue actions during outage | - | 34.1 ms | INFO |
| A: acknowledged calls without an alert row (lost alerts) | 0 | 0 | PASS |
| A: eligible alerts sent after recovery | all 2 | 2 of 2 | PASS |
| A: slowest eligible alert, recovery -> sent | <= 60 s | 4.9 s | PASS |
| A: stale alerts sent (ticket no longer CALLED) | 0 | 0 (suppressed: 18) | PASS |
| A: emails received by provider = eligible alerts | 2 | 2 | PASS |
| A: alerts still PENDING at the end | - | 0 | INFO |
| B: slowest API recovery after crash (usable again) | <= 60 s | 53.2 s | PASS |
| B: median API recovery after crash | - | 3.4 s | INFO |
| B: acknowledged call-next lost after crash | 0 of 10 | 0 of 10 | PASS |
| B: container restarts done by Docker (proof each crash happened) | - | 10 for 10 crashes | INFO |
| B: sessions still valid after restart | - | 10 of 10 | INFO |

## Files
- `qa/results/qa04-2026-11-29T23-47-03.csv`
- `qa/results/qa04-2026-11-29T23-47-03-outage-actions.csv`
- `qa/results/qa04-2026-11-29T23-47-03-alerts.csv`
- `qa/results/qa04-2026-11-29T23-47-03-crash-trials.csv`
