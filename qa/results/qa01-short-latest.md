# QA-01 Performance and freshness - 1m, 20 reads/s

Run: 2026-11-30T00:04:02.805Z  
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
| p95 read latency (GET /api/tickets/me) | <= 2000 ms | 6.6 ms | PASS |
| p95 write latency (join, cancel, call-next, start, complete) | <= 2000 ms | 15.8 ms | PASS |
| Unexpected server errors (5xx / no answer) | < 1 % | 0.000 % (0 of 1502) | PASS |
| Freshness = poll interval 3 s + p95 read (calculated) | <= 5 s | 3.01 s | PASS |
| Achieved read rate | - | 20.0 reads/s (1200 reads) | INFO |
| Achieved write rate | - | 5.0 writes/s (302 writes) | INFO |
| Other unexpected statuses (not 5xx) | - | 0 | INFO |
| Iterations k6 could not start on time (dropped) | - | 0 | INFO |
| p99 / max read latency | - | 8.2 / 42.6 ms | INFO |
| p99 / max write latency | - | 21.6 / 35.9 ms | INFO |
| Load phase / total run time (incl. sign-in) | - | 60 s / 70 s | INFO |

## Files
- `qa/results/qa01-short-2026-11-30T00-04-02.csv`
