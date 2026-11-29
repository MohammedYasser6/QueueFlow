# QA-04 Availability and recoverability - normal (outbox + worker)

Run: 2026-11-29T23:53:51.835Z  
Overall: **PASS**

## Method
- Mode: normal (outbox + worker). Real API over HTTP (docker compose stack); worker with the ADR-009 retry delays.
- Part B: 10 trials, 15 s apart (each an isolated crash: Docker resets its restart delay after 10 s of uptime); call-next is acknowledged (200), then the API's Node process is killed with SIGKILL inside the container (a real crash; docker kill would count as a manual stop); recovery = time until /health answers 200; the ticket and its outbox row are then checked in the database and the student's old session cookie is reused.

## Results
| Metric | Target | Measured | Result |
|---|---|---|---|
| B: slowest API recovery after crash (usable again) | <= 60 s | 2.6 s | PASS |
| B: median API recovery after crash | - | 2.2 s | INFO |
| B: acknowledged call-next lost after crash | 0 of 10 | 0 of 10 | PASS |
| B: container restarts done by Docker (proof each crash happened) | - | 10 for 10 crashes | INFO |
| B: sessions still valid after restart | - | 10 of 10 | INFO |

## Files
- `qa/results/qa04-partB-2026-11-29T23-53-51.csv`
- `qa/results/qa04-partB-2026-11-29T23-53-51-crash-trials.csv`
