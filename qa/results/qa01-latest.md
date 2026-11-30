# QA-01 Performance and freshness - 10m, 20 reads/s

Run: 2026-11-30T00:14:27.997Z  
Overall: **PASS**

## Method
- k6 grafana/k6:1.0.0 in a container on the compose network, against the api container. Everything runs on one laptop (Docker Desktop), so k6, API, worker and database share the same CPU.
- 100 QA-only student accounts are signed in (100 concurrent sessions), plus both employees.
- Reads: GET /api/tickets/me at 20 reads/s, random student each time (FR-02 GET /api/queue is not built).
- Writes: 4/s students (each iteration one request: cancel a ticket the worker knows is waiting, otherwise join) + 1/s employees (call-next, start or complete, whichever is next at their counter) = 5 writes/s. Each employee iteration also does one uncounted GET /api/counters/me to decide its step.
- Server errors = 5xx or no answer. 404 "no active ticket" and 409 refusals in races are expected answers, counted separately.
- Freshness is calculated as the poll interval (3 s, ADR-008) + p95 read latency; SSE is deferred, so there is no per-change push to measure.

## Results
| Metric | Target | Measured | Result |
|---|---|---|---|
| p95 read latency (GET /api/tickets/me) | <= 2000 ms | 4.9 ms | PASS |
| p95 write latency (join, cancel, call-next, start, complete) | <= 2000 ms | 10.6 ms | PASS |
| Unexpected server errors (5xx / no answer) | < 1 % | 0.000 % (0 of 15003) | PASS |
| Freshness = poll interval 3 s + p95 read (calculated) | <= 5 s | 3.00 s | PASS |
| Achieved read rate | - | 20.0 reads/s (12001 reads) | INFO |
| Achieved write rate | - | 5.0 writes/s (3002 writes) | INFO |
| Other unexpected statuses (not 5xx) | - | 0 | INFO |
| Iterations k6 could not start on time (dropped) | - | 0 | INFO |
| p99 / max read latency | - | 5.8 / 43.7 ms | INFO |
| p99 / max write latency | - | 12.8 / 48.0 ms | INFO |
| Load phase / total run time (incl. sign-in) | - | 600 s / 612 s | INFO |

## Files
- `qa/results/qa01-2026-11-30T00-14-27.csv`
