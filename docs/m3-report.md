# QueueFlow — Milestone 3 Report: Architectural Prototype and Evaluation

CSE4203 Principles of Software Architecture, AASTMT. Team: Mohammed Yasser, Kareem Mohammed.
Design source: [`docs/QueueFlow.pdf`](QueueFlow.pdf) (requirements, quality scenarios QA-01..QA-06, views, ADR-001..006).

All quality-scenario numbers in this report were measured on 2026-11-30, before the manager page (FR-09, FR-11) was added, by the scripts named next to them, on one laptop
(Windows 10, Docker Desktop, Docker 29.6.1), with the whole system started by `docker compose up`.
Every result file named below is in [`qa/results/`](../qa/results/). Charts are generated from those files
by `npm run report:charts`; none are drawn by hand. Two scenarios (QA-05, QA-06) are run by people and
their results are **pending** at the time of writing; they are reported only once measured.

## Contents

1. [What was built](#1-what-was-built)
2. [Architecture and conformance](#2-architecture-and-conformance)
3. [Tactics implemented](#3-tactics-implemented)
4. [Quality attribute evidence](#4-quality-attribute-evidence) (QA-01 … QA-06)
5. [Design changes: new ADRs and scope changes](#5-design-changes)
6. [Tests and how to run them](#6-tests-and-how-to-run-them)
7. [Limitations and risks](#7-limitations-and-risks)

---

## 1. What was built

The prototype is the design's chosen style (ADR-001): a client-server system with a **layered modular
monolith** API, a **separate notification worker**, and **PostgreSQL** as the single source of truth.
It starts with one command (`docker compose up`) and ships demo accounts.

| Use case | Priority (design) | Status in the prototype |
|---|---|---|
| FR-01 sign in with role permissions | Must, Core | Done (server-side sessions, HttpOnly cookie) |
| FR-03 join the queue, idempotent | Must, Core | Done |
| FR-04 view my ticket, people ahead, counter | Must, Core | Done (page refreshes every 3 s) |
| FR-06 call the earliest WAITING ticket | Must, Core | Done |
| FR-07 start and complete service | Must, Core | Done |
| FR-10 email when called, with retries | Must, Core | Done (outbox + worker + fake provider) |
| FR-05 cancel own WAITING ticket | Must, Next | Added because QA-02 and QA-03 need it |
| FR-09 open/close entry, pause/activate counters | Must, Next | Done (manager page) |
| FR-11 grant/revoke employee access, assign employees to counters | Must, seed script | Done (manager page) |
| FR-02, FR-08, FR-12..14 | | Not built (see scope changes, section 5) |

Containers: `db` (PostgreSQL 16), `api` (Fastify, serves the pages too), `worker` (notification worker,
same image), `fake-email` (demo email provider with a failure switch), `fake-email-v2` (second provider
with a different API, for QA-06).

---

## 2. Architecture and conformance

### 2.1 Mapping: design components → code

The names are those of the component view (design section 5.2) and the container view (section 5.1).

| Design element | Layer | Folder / file | Main functions or classes |
|---|---|---|---|
| Web SPA (now plain pages, ADR-007) | browser | `api/public/` (`login.html`, `student.html`, `employee.html`, `manager.html`, `app.js`, `style.css`) | `callApi`, `initStudentPage`, `initEmployeePage`, `initManagerPage` |
| REST controllers | http | `api/src/http/routes/` (`authRoutes.ts`, `ticketRoutes.ts`, `counterRoutes.ts`, `userRoutes.ts`, `officeRoutes.ts`) | `register…Routes` |
| Auth and role check | http | `api/src/http/authMiddleware.ts` | `requireRole`, `requireCsrfHeader` |
| Error format (design 6.2) | http | `api/src/http/errorHandler.ts` | `handleError`, `sendError` |
| Web server and wiring | http | `api/src/http/server.ts`, `startServer.ts` | `buildServer`, `startServer` |
| SSE gateway, event bus | - | not built (ADR-008: polling) | - |
| Application services | application | `api/src/application/` | `QueueService`, `CounterService`, `AuthService`, `AdminService` |
| Ticket state machine + policies | domain | `api/src/domain/ticketStateMachine.ts`, `queuePolicies.ts`, `retryPolicy.ts` | `assertTransition`, `assertEntryOpen`, `assertCounterCanCallNext`, `nextRetryDelayMs` |
| Ports | domain | `api/src/domain/ports.ts` | `TicketRepository`, `CounterRepository`, `SessionRepository`, `UserRepository`, `OfficeRepository`, `OutboxRepository`, `PasswordChecker`, `EmailPort` |
| Postgres adapters | adapters | `api/src/adapters/postgres/` | `Postgres…Repository`, `createDatabasePool` |
| Password adapter | adapters | `api/src/adapters/security/bcryptPasswordChecker.ts` | `BcryptPasswordChecker` |
| EmailPort adapter | adapters | `api/src/adapters/email/httpEmailSender.ts` | `HttpEmailSender` |
| Notification worker (poller, stale check, retry) | worker | `api/src/worker/notificationWorker.ts`, `startWorker.ts` | `startNotificationWorker`, `sendPendingAlerts`, `processAlert`, `isAlertStale`, `handleFailedSend` |
| PostgreSQL (tables, unique indexes) | data | `db/schema.sql`, `db/seed.sql` | `one_active_ticket_per_student`, `one_active_ticket_per_counter`, `notification_outbox` |
| Email delivery service (external) | external | `fake-email/server.js`, `fake-email-v2/server.js` (ADR-011) | - |
| Deployment (one command) | infrastructure | `docker-compose.yml`, `Dockerfile` | `restart: unless-stopped`, health checks |

A function-level index for the presentation is in [`docs/WHERE-IS-IT.md`](WHERE-IS-IT.md).

### 2.2 Automated dependency rules

The layer rules of the design are checked by **dependency-cruiser** (`npm run check:arch`, config in
[`.dependency-cruiser.js`](../.dependency-cruiser.js)). Each rule has a comment that says why it exists.

| Rule | Meaning |
|---|---|
| `domain-is-pure` | `domain/` imports nothing outside `domain/`: no other layer, no npm package. |
| `application-only-uses-domain` | `application/` imports only `domain/` and Node built-ins. All I/O goes through ports. |
| `adapters-not-http-or-worker` | Adapters never import the web layer or the worker. |
| `nobody-imports-http` | Only `http/` itself may import `http/`. |
| `http-does-not-import-worker` | API and worker stay separate processes (ADR-003). |
| `only-start-files-use-adapters` | Inside `http/` and `worker/`, only `startServer.ts` and `startWorker.ts` may import adapters (wiring). |
| `no-circular`, `no-unresolvable` | No import cycles; every import resolves. |

Result on the current code: **no violations (36 modules, 97 dependencies)**.

**The rules were tested against deliberate violations.** Five forbidden imports were added on purpose, the
check was run, and the files were restored with `git checkout`:

```
only-start-files-use-adapters: http/routes/ticketRoutes.ts → adapters/postgres/userRepository.ts
nobody-imports-http:           worker/notificationWorker.ts → http/server.ts
domain-is-pure:                domain/ports.ts → node_modules/pg
application-only-uses-domain:  application/queueService.ts → adapters/postgres/ticketRepository.ts
application-only-uses-domain:  application/authService.ts → node_modules/fastify
x 5 dependency violations (5 errors) - exit code 5
```

The first version of the configuration missed the `domain → pg` violation, because npm packages were
filtered out of the graph before the rules ran. This demo found it, and the configuration was fixed
(`includeOnly: '^(api/src/|node_modules/)'`).

### 2.3 Erosion prevention

- **Automated rules** (above) fail the check as soon as a layer boundary is crossed.
- **Ports keep the services free of I/O.** The service unit tests run against in-memory implementations
  of the ports (`api/test/unit/inMemoryPorts.ts`), which only works because the services depend on
  interfaces, not on PostgreSQL or Fastify.
- **Integration tests cross every boundary** on a real database (section 6), so wiring mistakes surface.
- **Contract tests for the EmailPort** (`api/test/contract/emailPortContract.ts`): every email adapter must
  pass the same suite, which is what QA-06 relies on.
- **Comment tags** (`[QA-02]`, `[QA-03]`, …) mark every tactic, so a reviewer can find and protect them.

---

## 3. Tactics implemented

| Tactic | Quality attribute / scenario | Where (file → function) |
|---|---|---|
| Row lock `FOR UPDATE SKIP LOCKED` in call-next | Consistency, QA-02 | `ticketRepository.ts` → `callNextWaitingTicket` |
| Partial unique indexes: one active ticket per student and per counter | Consistency, QA-02 | `db/schema.sql`; refusals handled in `insertWaitingTicket`, `callNextWaitingTicket` |
| Idempotent join | Reliability under retries, QA-02 | `queueService.ts` → `joinQueue` |
| State machine + compare-and-set updates (`UPDATE … WHERE status = …`) | Consistency, QA-02 | `ticketStateMachine.ts` → `assertTransition`; `ticketRepository.ts` → `cancelWaitingTicket`, `startCalledTicket`, `completeInServiceTicket` |
| Authenticate and check the role on every request; server-side sessions | Security, QA-03 | `authMiddleware.ts` → `requireRole`; `sessionRepository.ts` → `findUserBySessionId` |
| Ownership checks in services; foreign ticket → 404 | Privacy, QA-03 | `queueService.ts` → `cancelTicket`; `counterService.ts` → `requireOwnCounter`, `requireTicketAtMyCounter` |
| CSRF header; HttpOnly + SameSite cookie | Security, QA-03 | `authMiddleware.ts` → `requireCsrfHeader`; `authRoutes.ts` (ADR-010) |
| Denial logging without sensitive data | Security, QA-03 | `authMiddleware.ts` → `logDenial`; `errorHandler.ts` → `handleError` |
| Transactional outbox + separate worker | Availability, QA-04 | `ticketRepository.ts` → `callNextWaitingTicket`; `notificationWorker.ts` |
| Bounded retry, give-up after 15 min, stale-alert suppression | Availability, QA-04 | `retryPolicy.ts`; `notificationWorker.ts` → `handleFailedSend`, `isAlertStale` (ADR-009) |
| Supervisor restart + health check | Recoverability, QA-04 | `docker-compose.yml` `restart: unless-stopped`; `server.ts` `GET /health` |
| Port and adapter for the email provider | Modifiability, QA-06 | `ports.ts` → `EmailPort`; `httpEmailSender.ts` |

---

## 4. Quality attribute evidence

| Scenario | How | Result |
|---|---|---|
| QA-01 Performance and freshness | `npm run qa:01` (k6) | **PASS** (both loads) |
| QA-02 Reliability and consistency | `npm run qa:02` (+ `--unsafe` modes) | **PASS**; FAIL with tactics removed |
| QA-03 Security and privacy | `npm run qa:03` | **PASS** (30 of 30) |
| QA-04 Availability and recoverability | `npm run qa:04` (+ `--unsafe`) | **PASS**; FAIL without the outbox |
| QA-05 Usability | manual session, `npm run qa:05` | **Pending**: kit ready, not yet run |
| QA-06 Modifiability | timed exercise, `npm run qa:06:check` | **Pending**: kit ready, not yet run |

Each automated script resets the database, runs against the real API over HTTP, prints a
`target | measured | PASS/FAIL` table and saves a summary CSV, raw CSVs and a markdown summary.

### QA-01 Performance and status freshness

**Method.** `npm run qa:01` starts k6 (`grafana/k6:1.0.0`) in a container on the compose network. It signs in
100 QA-only student accounts (100 concurrent sessions) and both employees, then for 10 minutes sends:
reads `GET /api/tickets/me` at 20 per second (a random student each time; FR-02 `GET /api/queue` is not
built), and writes at 5 per second (4/s students join, or cancel a ticket they hold; 1/s employees call
next, start or complete). Server errors = 5xx or no answer; expected answers such as 404 "no active ticket"
or 409 refusals in races are not errors. Freshness is calculated: 3 s poll interval (ADR-008) + p95 read
latency. A second run, `--realistic-polling`, uses the read rate that 100 students polling every 3 s really
produce (33.3 reads/s), because the design (ADR-004) argued that this load would be a problem.

**Results.** Files: `qa01-2026-11-30T00-14-27.md`, `qa01-realistic-polling-2026-11-30T00-24-42.md`.

| Metric | Target | Scenario load: 20 reads/s + 5 writes/s | Real polling: 33.3 reads/s + 5 writes/s |
|---|---|---|---|
| p95 read latency | <= 2 s | **4.9 ms** PASS | **5.6 ms** PASS |
| p95 write latency | <= 2 s | **10.6 ms** PASS | **11.7 ms** PASS |
| Unexpected server errors | < 1 % | **0 of 15,003** PASS | **0 of 23,003** PASS |
| Freshness = 3 s + p95 read (calculated) | <= 5 s | **3.00 s** PASS | **3.01 s** PASS |
| Achieved rates | - | 20.0 reads/s, 5.0 writes/s | 33.3 reads/s, 5.0 writes/s |
| p99 / max read latency | - | 5.8 / 43.7 ms | 7.4 / 45.8 ms |
| p99 / max write latency | - | 12.8 / 48.0 ms | 17.2 / 128.6 ms |
| Iterations k6 could not start on time | - | 0 | 0 |

![QA-01 latency](charts/qa01-latency.svg)

**Interpretation.** Met, by a wide margin, at both loads. The real polling load, which the design expected
to exceed its read budget, still gives a p95 read of 5.6 ms, so 3-second polling is acceptable for the
prototype (ADR-008). Two limits: freshness is calculated, not measured per change, because there is no push
channel; and everything ran on one machine with no real network between client and server, so a deployed
system over the internet would show higher latencies (still far from 2 s at this load).

### QA-02 Reliability and data consistency

**Method.** `npm run qa:02`, 1,000 rounds per part, through the real API:
(A) two students join, then **both counters call next at the same moment**; (B) **100 bursts of 10
simultaneous joins** by the same student; (C) a student's **cancel and a counter's call-next** are sent
together, each after a random 0–8 ms delay (cancel +2 ms, because it is the shorter request), so that both
orders and real overlaps happen. After each round the database is read to count what was really committed.
To show that the tactics are what make it pass, the same script was run with the tactics switched off
(ADR-012): `--unsafe` uses a deliberately naive repository (plain `SELECT` then `UPDATE`, no lock, no
compare-and-set, no duplicate handling), and `--unsafe --no-indexes` also drops the two unique indexes.

**Results.** Files: `qa02-2026-11-29T23-31-38.md`, `qa02-unsafe-2026-11-29T23-34-02.md`,
`qa02-unsafe-no-indexes-2026-11-29T23-36-38.md` (plus per-round CSVs).

| Metric (target) | Normal | `--unsafe` (indexes kept) | `--unsafe --no-indexes` |
|---|---|---|---|
| Double assignments in 1,000 paired call-next (0) | **0** | 923 | 933 |
| Paired calls not giving 2 distinct tickets (0) | **0** | 923 | 933 |
| Duplicate active tickets in 1,000 repeated joins (0) | **0** | 0 (index refused them) | 724 |
| Join bursts answered with different ticket ids (0 of 100) | **0** | 0 | 92 |
| Invalid committed transitions in 1,000 cancel/call races (0) | **0** | 606 | 570 |
| Server errors (5xx) in 5,000 requests (0) | **0** | 422 (refused joins) | 0 |
| p95 call-next / join / cancel | 28.7 / 43.7 / 27.3 ms | 32.0 / 63.8 / 26.6 ms | 33.1 / 53.6 / 26.8 ms |
| Overall | **PASS** | FAIL | FAIL |

In the normal run the cancel won 658 races and the call-next 342, so both orders were exercised.

![QA-02 violations](charts/qa02-violations.svg)

**Interpretation.** Met: zero violations of every kind. The unsafe runs show what each layer contributes:
without the row lock and compare-and-set, 92 % of paired calls assigned the same ticket twice and 61 % of
races committed an invalid state; the unique index alone still blocked every duplicate join (as 422 errors
instead of duplicates), and only when it was also dropped did 724 duplicate tickets appear. The database
constraints are a real second line of defence, not decoration (ADR-002).

### QA-03 Security and privacy

**Method.** `npm run qa:03` runs 30 negative cases over HTTP. Setup: student3 joins and is called at
counter 1; student1 joins and waits; student2 is the attacker. For each case: optional preparation (for
example an expired or logged-out session), a **database fingerprint** (all tickets' status/counter/version,
all roles, outbox and session counts, office settings), one request, the fingerprint again. A response
counts as a leak if it contains another student's ticket id, username or email. Afterwards the API log of
the run is read: every denial must appear as an `access_denied` entry with its request id, and no log line
may contain a session id, password or email. Positive control: the manager changes a role and back, to show
the route works. There is deliberately **no unsafe mode** here (ADR-012): a switch inside the security code
would be a real vulnerability if left on.

**Results.** File: `qa03-2026-11-29T23-59-25.md` (per-case CSV alongside).

| Metric | Target | Measured | Result |
|---|---|---|---|
| Negative cases denied with the expected 401/403/404 | 30 of 30 | 30 of 30 | PASS |
| Responses containing another student's data | 0 | 0 | PASS |
| Unauthorised state changes (fingerprint changed) | 0 | 0 | PASS |
| Denials found in the API log by request id | 28 of 28 | 28 of 28 | PASS |
| Log lines containing a session id, password or email | 0 | 0 | PASS |

| Group | Cases | Expected | As expected |
|---|---|---|---|
| No or bad identity (no cookie ×6, forged, expired, after logout, wrong password) | 10 | 401 | 10 |
| Missing CSRF header | 2 | 403 | 2 |
| Wrong role (student → staff actions, employee → student actions, manager → call-next) | 7 | 403 | 7 |
| Role change by non-manager | 3 | 403 | 3 |
| Other students' tickets (cancel foreign / guessed / SQL-injection id, read without ticket) | 4 | 404 | 4 |
| Other counters (call-next on another or unknown counter, start/complete another's ticket) | 4 | 403 | 4 |

**Interpretation.** Met. Identity, role and ownership are checked on every request (middleware for
identity and role, services for ownership), foreign tickets are indistinguishable from missing ones, and no
denied request changed anything. Not covered: password guessing (no login rate limiting, ADR-010) and
transport security (plain http in the demo, ADR-010).

### QA-04 Availability and recoverability

**Method, Part A (email outage).** `npm run qa:04` switches the fake provider into FAIL mode (503) for
**5 minutes** and runs **100 scripted queue actions** (join, call-next, start, complete, cancel, my-ticket)
spread over the outage. Nine cycles start service on every called ticket (their alerts become stale); the
last cycle leaves both counters with a CALLED ticket (their alerts stay eligible). Then the provider is
switched back on and every alert's outcome is read from the outbox; times use the database clock.
**Without the tactic:** `--unsafe` restarts the API so that call-next sends the email inside the request
(the option rejected in ADR-003).

**Method, Part B (process crash).** 10 trials: call-next is acknowledged (200), then the API's Node process
is killed with SIGKILL **inside** the container. Recovery = time until `GET /health` answers 200; then the
ticket and its outbox row are checked in the database and the student's old session cookie is reused.
Run twice: 15 s between crashes (each an isolated failure) and back to back (a crash loop).

**Finding about the method.** `docker kill` cannot be used for Part B: Docker treats it as a manual stop,
and `restart: unless-stopped` deliberately ignores manual stops (observed: the container stayed `exited`
with restart count 0). Killing the process inside the container is a real crash, and Docker restarted it.

**Design change found by this scenario (ADR-009).** The design's retry schedule (5 s, 15 s, 45 s, 2 min,
then every 5 min; max 8 attempts) cannot meet the 60 s target after a 5-minute outage. Calculated for an
alert created when the outage starts:

| Schedule | Attempt times (s) | First attempt after recovery at 300 s | Target <= 60 s |
|---|---|---|---|
| ADR-003 original | 0, 5, 20, 65, 185, **485** | 185 s after recovery | Not met |
| ADR-009: 5 s, 15 s, then every 30 s; give up after 15 min | 0, 5, 20, 50, 80, …, 290, **320** | 20 s after recovery | Met |

Worst case with ADR-009 for any alert: 30 s (longest delay) + 2 s (worker poll) + send time (< 5 s) < 37 s.

![Retry schedules (calculated)](charts/qa04-retry-schedules.svg)

**Results, Part A.** File: `qa04-2026-11-29T23-47-03.md`.

| Metric | Target | Measured | Result |
|---|---|---|---|
| Queue actions failed during the 5-minute outage | 0 of 100 | 0 of 100 | PASS |
| p95 latency of queue actions during the outage | - | 34.1 ms | info |
| Acknowledged calls without an alert row (lost alerts) | 0 | 0 | PASS |
| Eligible alerts sent after recovery | all | 2 of 2 | PASS |
| Slowest eligible alert, recovery → sent | <= 60 s | 4.9 s (other 0.8 s) | PASS |
| Stale alerts sent | 0 | 0 (18 suppressed) | PASS |
| Emails received by the provider | 2 | 2 | PASS |

Without the outbox (`qa04-unsafe-2026-11-29T23-48-22.md`, 1-minute outage): **56 of 100 actions failed**.
All 20 call-next requests returned 500, and the 36 start/complete actions depending on them could not run.

**Results, Part B.** Files: `qa04-partB-2026-11-29T23-53-51.md` (isolated) and `qa04-2026-11-29T23-47-03.md` (crash loop).

| Run | Recovery per trial (ms) | Slowest | Acknowledged changes lost | Docker restarts | Sessions valid after |
|---|---|---|---|---|---|
| Isolated crashes, 15 s apart | 2212, 1975, 2219, 2559, 2094, 2084, 2161, 2178, 2162, 2166 | **2.6 s** PASS | 0 of 10 | 10 of 10 | 10 of 10 |
| Crash loop, back to back | 2077, 2037, 2061, 2700, 3406, 5010, 8147, 14552, 27355, 53195 | **53.2 s** PASS (barely) | 0 of 10 | 10 of 10 | 10 of 10 |

![QA-04 crash recovery](charts/qa04-crash-recovery.svg)

**Interpretation.** Met. The queue kept working through the whole outage, no alert was lost, the eligible
alerts went out within 5 s of recovery, stale ones were suppressed, and no acknowledged change was lost in
20 crashes. The unsafe run shows the outbox is what makes this work. Limits: with only 2 counters, at most
2 alerts can be eligible at the moment of recovery. The crash-loop run is a finding, not a pass to rely on:
Docker doubles its restart delay after each restart and only resets it after 10 s of uptime, so an API that
keeps crashing comes back more slowly each time; an 11th back-to-back crash would likely exceed 60 s. The
restart policy covers isolated failures; a crash loop needs its cause fixed (logs and alerting).

### QA-05 Usability — pending

**Method (prepared, not yet run).** Kit in [`qa/qa05-usability/`](../qa/qa05-usability/README.md): first-time
student users (at least 5, target 10) on their phone browsers, no coaching, task sheet "sign in as student1,
join, say how many people are ahead". Before each participant `npm run qa:05:prepare` resets the queue,
puts 2–4 other students in front and records the previous participant's ticket counts from the database.
The observer times from touching the phone to saying the position (`timer.html`) and fills one observation
form. `npm run qa:05` computes: joined + correct position + no help + <= 60 s (target >= 8 of 10, or
"indicative" with 5–9 participants), and second active tickets from the database (target 0).

**Results.** _Not yet measured. To be filled in from `qa/results/qa05-latest.md` after the session._

### QA-06 Modifiability — pending

**Method (prepared, not yet run).** Kit in [`qa/qa06-modifiability/`](../qa/qa06-modifiability/INSTRUCTIONS.md):
a second provider, `fake-email-v2`, with a deliberately different API (Bearer key, nested body, different
status codes, `retryable` flag; see `PROVIDER-V2-API.md`). One team member writes `emailV2Sender.ts` behind
the existing `EmailPort` and its contract test, and makes the worker select it with `EMAIL_PROVIDER=v2`,
while the other times the work. `npm run qa:06:check -- --since <start commit>` then checks: no change under
`api/src/domain/`, in `queueService.ts`, `counterService.ts`, `ticketRepository.ts` or `db/`; the adapter
and its contract test exist; `npm test` and `check:arch` pass; one call-next delivers an email through v2
end to end; working time <= 4 h. Finally `npm run qa:02` must still pass. The check script was itself tested:
on unchanged code it reports the missing adapter, and a deliberate edit of `domain/ports.ts` was flagged.

**Results.** _Not yet measured. To be filled in from `qa/results/qa06-latest.md` after the exercise._

---

## 5. Design changes

### 5.1 New architecture decision records

All in [`docs/adr/`](adr/), in the same format as ADR-001..006.

| ADR | Decision | Relation to the M2 design |
|---|---|---|
| [ADR-007](adr/ADR-007-plain-html-frontend.md) | Plain HTML + vanilla JavaScript served by the API, no build step | Supersedes the SPA part of ADR-001 |
| [ADR-008](adr/ADR-008-polling-instead-of-sse.md) | Poll every 3 s; SSE deferred (backed by QA-01 data) | Prototype simplification of ADR-004 |
| [ADR-009](adr/ADR-009-bounded-retry-delay.md) | Retry 5 s, 15 s, then every 30 s; give up after 15 min | Supersedes the retry parameters of ADR-003 |
| [ADR-010](adr/ADR-010-authentication-implementation.md) | bcrypt; CSRF via custom header; `COOKIE_SECURE` (demo/LAN only); no rate limiting yet | Supersedes parts of ADR-005 |
| [ADR-011](adr/ADR-011-local-fake-email-providers.md) | Local fake providers (v1 + v2) instead of Resend | Supersedes the provider choice of ADR-006 |
| [ADR-012](adr/ADR-012-qa-instrumentation.md) | QA switches (`QUEUE_SAFETY`, `EMAIL_MODE`) off by default; test ports on 127.0.0.1 only | New; adds to the deployment view |

### 5.2 Scope changes

| Item | Change | Reason |
|---|---|---|
| FR-05 cancel own WAITING ticket | Added (was "Next"). Compare-and-set update; cancelling another student's ticket returns 404. | QA-02 needs cancel/call races and QA-03 needs "cancel another student's ticket". |
| FR-09 `PUT /api/office/entry`, `PATCH /api/counters/{id}` | Added with a manager page. Closing entry refuses new joins and keeps existing tickets. A paused counter cannot call next but can finish its current ticket. | "Must" requirement; built after the six core use cases were finished. |
| FR-11 `PUT /api/users/{id}/role`, `PATCH /api/counters/{id}` | Added: manager only; STUDENT ↔ EMPLOYEE only; never creates or changes a manager. One employee per counter; an employee must leave the counter before losing the role; a counter serving a ticket cannot be left without an employee. | "Must" requirement; QA-03 also tests "role change by a non-manager". |
| `GET /api/office` | Added (not in the design's API table). Read-only, manager only: entry state, waiting count, counters, people (no email addresses). | The manager page needs it. It changes no state. |
| `GET /api/counters/me` | Added (not in the design's API table). Read-only. | The employee page needs the counter, its current ticket and the waiting count. |
| FR-02 `GET /api/queue` | Not built. | Not one of the six core use cases; QA-01 uses `GET /api/tickets/me` as its read request. |
| FR-08, FR-12..14 | Not built. | FR-08 (no-show) is still open: a student who does not come keeps the counter busy until the employee starts and completes the ticket. FR-12..14 are optional or excluded in the design. |
| SSE stream `GET /api/stream` | Not built. | ADR-008. |

---

## 6. Tests and how to run them

Prerequisites: Docker Desktop and Node.js 22 or newer. Run `npm install` once.

| Command | What it runs | Needs | Current result |
|---|---|---|---|
| `npm test` | 61 unit tests (domain rules; services with in-memory ports; worker; retry policy) + 6 EmailPort contract tests | nothing | 67 passed |
| `npm run test:integration` | 16 tests across all layers on real PostgreSQL (separate database `queueflow_test`): full ticket life cycle over HTTP, real concurrency (duplicate joins, paired calls, cancel/call races, index safety net), worker with the real outbox, manager actions and their refusals | `docker compose up -d db` | 16 passed |
| `npm run check:arch` | dependency-cruiser layer rules | nothing | 0 violations |
| `npm run typecheck` | TypeScript, including tests and QA scripts | nothing | 0 errors |
| `npm run qa:01` … `qa:04` | QA scenarios (section 4); `-- --short`, `-- --unsafe`, `-- --minutes 1` for demos | `docker compose up -d` | see section 4 |
| `npm run report:charts` | Regenerates `docs/charts/*.svg` from `qa/results/` | nothing | - |

The main integration test across component boundaries is
[`api/test/integration/ticketFlow.integration.test.ts`](../api/test/integration/ticketFlow.integration.test.ts):
each request goes route → middleware → service → domain rules → Postgres repository → real PostgreSQL.

---

## 7. Limitations and risks

| Limitation / risk | Effect | Mitigation or next step |
|---|---|---|
| All measurements on one laptop; no network between client and server | Latencies are optimistic | Repeat QA-01 on the demo VM (OI-1) |
| Freshness is calculated (poll + p95), not measured per change | QA-01 freshness is indirect evidence | Add SSE (ADR-004) and measure event delay |
| At most 2 eligible alerts at recovery (2 counters) | QA-04 alert recovery is a small sample | Repeat the outage several times, or add counters in a test seed |
| Crash loops slow down Docker restarts (53 s at the 10th) | Repeated crashes could exceed 60 s | Alerting on restarts; fix root causes |
| No login rate limiting (ADR-010) | Online password guessing possible | Per-IP and per-account limit before a pilot |
| Plain http with `COOKIE_SECURE=false` in the demo | Session cookie visible on the network | HTTPS + `COOKIE_SECURE=true` in any real deployment |
| QA-only adapters ship in the image (ADR-012) | A wrong environment variable disables a tactic | Safe defaults, startup warning, `/health` shows the mode |
| At-least-once email (design risk R5) | A crash between send and `SENT` can duplicate an email | Accepted; the v2 provider's `dedupeId` would remove duplicates |
| QA-05 and QA-06 not yet run | Two scenarios have no evidence yet | Kits are ready; run before the presentation |
