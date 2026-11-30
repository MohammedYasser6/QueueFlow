# QueueFlow — Milestone 3 Report

_Draft. The full report (QA results, mapping table, ADRs, test instructions) is written in step 8._

## Scope changes

| Item | Change | Reason |
|---|---|---|
| FR-05 cancel own WAITING ticket | Added to the prototype (it was "Next" in the design). Implemented as a compare-and-set update (`UPDATE ... WHERE status = 'WAITING'`). Cancelling another student's ticket returns 404. | QA-02 needs cancel/call races and QA-03 needs "cancel another student's ticket" as a negative case. |
| FR-02 `GET /api/queue` | Left out of the prototype. | Not one of the six core use cases. The QA-01 load test uses `GET /api/tickets/me` as its read request instead. |
| `GET /api/counters/me` | Added (not in the design's API table). Read-only: the employee's counter, its current ticket and the waiting count. | The employee page needs this to show what to do next. It changes no state. |
| FR-11 `PUT /api/users/{id}/role` (minimal) | Added: manager only; can move an account between STUDENT and EMPLOYEE; can never create or change a manager. No UI. | QA-03 tests "role change by a non-manager"; without the route that case would prove nothing. |

## QA-01 Performance and status freshness (draft)

Measured 2026-11-30 with `npm run qa:01` (k6 `grafana/k6:1.0.0` in a container on the compose network).
Everything ran on one laptop with Docker Desktop, so k6, API, worker and database shared the same CPU.
100 QA-only student accounts were signed in (100 concurrent sessions); the read request is
`GET /api/tickets/me` because FR-02 `GET /api/queue` is not in the prototype.

| Metric | Target | Scenario load: 20 reads/s + 5 writes/s, 10 min | Real polling: 100 users every 3 s = 33.3 reads/s + 5 writes/s, 10 min |
|---|---|---|---|
| p95 read latency | <= 2 s | **4.9 ms** PASS | **5.6 ms** PASS |
| p95 write latency | <= 2 s | **10.6 ms** PASS | **11.7 ms** PASS |
| Unexpected server errors (5xx / no answer) | < 1 % | **0 of 15,003** PASS | **0 of 23,003** PASS |
| Freshness = 3 s poll + p95 read (calculated) | <= 5 s | **3.00 s** PASS | **3.01 s** PASS |
| Achieved rates | - | 20.0 reads/s, 5.0 writes/s | 33.3 reads/s, 5.0 writes/s |
| p99 / max read latency | - | 5.8 / 43.7 ms | 7.4 / 45.8 ms |
| p99 / max write latency | - | 12.8 / 48.0 ms | 17.2 / 128.6 ms |
| Dropped iterations (k6 could not keep the rate) | - | 0 | 0 |

Files: `qa/results/qa01-2026-11-30T00-14-27.md`, `qa/results/qa01-realistic-polling-2026-11-30T00-24-42.md`.

Interpretation: both loads are far inside the targets. The second run answers the ADR-004 concern
directly: polling every 3 s really produces 33.3 reads/s (above the scenario's 20 reads/s budget), and the
API still answers with a p95 of 5.6 ms, so polling is acceptable for the prototype (ADR-008).
Limitations: freshness is calculated (poll interval + p95 read), not measured per status change, because
SSE is deferred; a laptop with no network between client and server gives lower latencies than a real
deployment over the internet would.

## QA-02 Reliability and data consistency (draft)

Measured 2026-11-30 with `npm run qa:02` (1,000 rounds per part, real API over HTTP). The same script
was run with the tactics switched off to show that the tactics are what make it pass.

| Metric (target) | Normal | `--unsafe` (naive code, indexes kept) | `--unsafe --no-indexes` |
|---|---|---|---|
| Double assignments in 1,000 paired call-next (0) | **0** | 923 | 933 |
| Paired calls not giving 2 distinct tickets (0) | **0** | 923 | 933 |
| Duplicate active tickets in 1,000 repeated joins (0) | **0** | 0 (index refused them) | 724 |
| Join bursts answered with different ticket ids (0 of 100) | **0** | 0 | 92 |
| Invalid committed transitions in 1,000 cancel/call races (0) | **0** | 606 | 570 |
| Server errors (5xx) of 5,000 requests (0) | **0** | 422 (refused joins) | 0 |
| p95 call-next / join / cancel | 28.7 / 43.7 / 27.3 ms | 32.0 / 63.8 / 26.6 ms | 33.1 / 53.6 / 26.8 ms |
| Overall | **PASS** | FAIL | FAIL |

Race mix in the normal run: the cancel won 658 races and the call-next 342, so both orders were exercised.
Files: `qa/results/qa02-2026-11-29T23-31-38.md`, `qa02-unsafe-2026-11-29T23-34-02.md`,
`qa02-unsafe-no-indexes-2026-11-29T23-36-38.md` (plus raw CSVs per round).

## QA-03 Security and privacy (draft)

Measured 2026-11-30 with `npm run qa:03` (file `qa/results/qa03-2026-11-29T23-59-25.md`, per-case CSV alongside).

| Metric | Target | Measured | Result |
|---|---|---|---|
| Negative cases denied with the expected 401/403/404 | 30 of 30 | 30 of 30 | PASS |
| Responses containing another student's data | 0 | 0 | PASS |
| Unauthorised state changes (database fingerprint before/after) | 0 | 0 | PASS |
| Denials found in the API log by request id | 28 of 28 | 28 of 28 | PASS |
| Log lines containing a session id, password or email | 0 | 0 | PASS |

Cases by group: no identity 10 (401), missing CSRF header 2 (403), wrong role 7 (403), role change by
non-manager 3 (403), other students' tickets 4 (404), other counters 4 (403). The two cases that are not
access denials (wrong password, "my ticket" without a ticket) are not expected in the denial log.
Positive control: the manager can change a role, so the 403s are not caused by a broken route.

No `--unsafe` mode for QA-03, on purpose: turning authorisation off would need a switch inside the real
security code (middleware or services), and a forgotten switch there would be a real vulnerability.

## QA-04 Availability and recoverability (draft)

### Retry schedule: why it was changed (ADR-009)

These timelines are **calculations** from the two schedules, not measurements. They assume an alert
is created at the moment a 5-minute (300 s) email outage starts, and the provider recovers at 300 s.

| Schedule | Attempt times after alert creation | First attempt after recovery (300 s) | Delay after recovery | QA-04 target (≤ 60 s) |
|---|---|---|---|---|
| ADR-003 original: 5 s, 15 s, 45 s, 2 min, then 5 min; max 8 | 0, 5, 20, 65, 185, **485** | 485 s | **185 s** | **Not met** |
| ADR-009: 5 s, 15 s, then every 30 s; give up after 15 min | 0, 5, 20, 50, 80, 110, 140, 170, 200, 230, 260, 290, **320** | 320 s | **20 s** (+ up to 2 s poll) | Met |

Worst case with ADR-009 for any alert: 30 s (longest delay) + 2 s (worker poll) + send time (< 5 s timeout) < 37 s.

### Finding: `docker kill` does not test the restart policy

Observed on 2026-11-30 (Docker 29.6.1): after `docker kill queueflow-worker-1` the container stayed
`exited` with restart count 0. Docker treats `docker kill` as a **manual stop**, and
`restart: unless-stopped` deliberately ignores manual stops. Killing the Node process **inside** the
container (`docker exec <container> kill -9 <node pid>`) behaves like a real crash: the container exited and
Docker restarted it after 963 ms. The QA-04 crash test therefore simulates the crash from inside the container.

### Measured results (2026-11-30, laptop, Docker Desktop, `docker compose up` stack)

**Part A: 5-minute email outage, 100 scripted queue actions** (`npm run qa:04`, file `qa/results/qa04-2026-11-29T23-47-03.md`)

| Metric | Target | Measured | Result |
|---|---|---|---|
| Queue actions failed during the outage | 0 of 100 | 0 of 100 | PASS |
| p95 latency of queue actions during the outage | - | 34.1 ms | info |
| Acknowledged calls without an alert row (lost alerts) | 0 | 0 | PASS |
| Eligible alerts sent after recovery | all | 2 of 2 | PASS |
| Slowest eligible alert, recovery -> sent | <= 60 s | 4.9 s (other: 0.8 s) | PASS |
| Stale alerts sent | 0 | 0 (18 suppressed) | PASS |

Limitation: with 2 counters, at most 2 alerts can still be eligible (ticket CALLED) at the moment of recovery.

**Without the tactic** (`npm run qa:04 -- --unsafe --part A --minutes 1`: email sent inside call-next, the
alternative rejected in ADR-003): **56 of 100** actions failed. All 20 call-next returned 500, and the 36
start/complete actions that depended on them could not run. The outbox is what keeps the queue working.

**Part B: API crash right after an acknowledged call-next** (SIGKILL of the Node process inside the container)

| Run | Gap between crashes | Recovery times (ms) | Slowest | Lost changes | Result |
|---|---|---|---|---|---|
| Isolated crashes (`--part B`, file `qa04-partB-2026-11-29T23-53-51.md`) | 15 s | 2212, 1975, 2219, 2559, 2094, 2084, 2161, 2178, 2162, 2166 | **2.6 s** | 0 of 10 | PASS |
| Crash loop (first run, file `qa04-2026-11-29T23-47-03.md`) | 0 s (back to back) | 2077, 2037, 2061, 2700, 3406, 5010, 8147, 14552, 27355, 53195 | **53.2 s** | 0 of 10 | PASS (barely) |

In both runs Docker restarted the container 10 times for 10 crashes, every acknowledged call-next was still
CALLED with its outbox row, and all 10 student sessions were still valid after the restart.

Interpretation: QA-04 describes a single process failure, which recovers in about 2 s. The crash-loop run is
kept as a finding: Docker doubles its restart delay after each restart and resets it only after 10 s of uptime,
so an API that keeps crashing becomes slower to come back each time. An 11th back-to-back crash would likely
exceed 60 s. The restart policy is enough for isolated failures; a crash loop needs its cause fixed (logs,
health alerting), which is outside this prototype.
