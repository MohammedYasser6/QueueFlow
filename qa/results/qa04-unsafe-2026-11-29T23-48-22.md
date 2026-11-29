# QA-04 Availability and recoverability - UNSAFE: email sent inside call-next (no outbox)

Run: 2026-11-29T23:48:22.891Z  
Overall: **FAIL**

## Method
- Mode: UNSAFE: email sent inside call-next (no outbox). Real API over HTTP (docker compose stack); worker with the ADR-009 retry delays.
- Part A: fake-email in FAIL mode (503) for 1 min; 100 scripted queue actions (join, call-next, start, complete, cancel, my-ticket) spread over the first 90% of the outage; the last cycle leaves both counters with a CALLED ticket so 2 alerts stay eligible; then the provider is switched back on and every alert's outcome is read from the outbox.

## Results
| Metric | Target | Measured | Result |
|---|---|---|---|
| A: queue actions failed during 1-min email outage | 0 of 100 | 56 of 100 | FAIL |
| A: p95 latency of queue actions during outage | - | 32.3 ms | INFO |
| A: alert delivery | - | not measured in --unsafe mode (no outbox: email is sent inside call-next) | INFO |

## Files
- `qa/results/qa04-unsafe-2026-11-29T23-48-22.csv`
- `qa/results/qa04-unsafe-2026-11-29T23-48-22-outage-actions.csv`
