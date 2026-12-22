# QueueFlow

A virtual queue for a university Student Services office. Students sign in, join the queue from their
phone and watch their position; employees call the next ticket, serve the student and complete the
ticket; the student gets an email when it is their turn.

Course project for **CSE4203 Principles of Software Architecture** (AASTMT), Milestone 3: architectural
prototype and quality evaluation. Team: Mohammed Yasser, Kareem Mohammed.

| Document | What it contains |
|---|---|
| [docs/QueueFlow.pdf](docs/QueueFlow.pdf) | The architecture design (requirements, quality scenarios, views, ADR-001..006) |
| [docs/m3-report.md](docs/m3-report.md) | **Milestone 3 report**: what was built, conformance, tactics, measured quality evidence, design changes |
| [docs/adr/](docs/adr/) | New architecture decisions ADR-007..012 |
| [docs/WHERE-IS-IT.md](docs/WHERE-IS-IT.md) | Feature / tactic → file → function |

## Architecture in one picture

```
 Browser pages (api/public)                     fake-email / fake-email-v2
        │  HTTP + session cookie                          ▲ HTTP
        ▼                                                 │
 ┌──────────────── api container ───────────────┐  ┌──── worker container ────┐
 │ http/        routes, auth + role check       │  │ worker/  outbox poller,  │
 │ application/ QueueService, CounterService,   │  │          stale check,    │
 │              AuthService, AdminService       │  │          retry (ADR-009) │
 │ domain/      state machine, policies, ports  │  │ uses domain + adapters   │
 │ adapters/    Postgres repositories, bcrypt   │  └───────────┬──────────────┘
 └──────────────────────┬───────────────────────┘              │
                        ▼                                       ▼
                 PostgreSQL 16: users, sessions, tickets, counters, notification_outbox
```

- **Layered modular monolith + separate worker** (ADR-001). Dependencies point inwards:
  `domain` imports nothing; `application` imports only `domain`; `adapters`, `http` and `worker` use
  `application` and `domain`; nothing imports `http`. Checked automatically by `npm run check:arch`.
- **Consistency (QA-02):** `FOR UPDATE SKIP LOCKED` in call-next, partial unique indexes (one active ticket
  per student and per counter), idempotent join, compare-and-set state changes.
- **Security (QA-03):** server-side sessions, role check on every request, ownership checks in the
  services (another student's ticket answers 404), CSRF header.
- **Availability (QA-04):** transactional outbox written in the same transaction as CALLED, a separate
  worker with bounded retries and stale-alert suppression, `restart: unless-stopped`.

## Run it (one command)

Requirements: **Docker Desktop** (running). For tests and QA scripts also **Node.js 22+**.

```powershell
docker compose up --build
```

Then open **http://localhost:3000**. The first start creates the database and the demo accounts.
To start again from an empty database: `docker compose down -v`, then `docker compose up --build`.

| Container | Port | Purpose |
|---|---|---|
| `api` | 3000 | REST API and the web pages |
| `worker` | - | Sends "your turn" emails from the outbox |
| `db` | 127.0.0.1:5433 | PostgreSQL 16 (published on localhost for tests and QA scripts only) |
| `fake-email` | 127.0.0.1:4000 | Demo email provider; logs emails; can be switched to fail |
| `fake-email-v2` | 127.0.0.1:4001 | Second provider with a different API, for the QA-06 exercise |

### Demo accounts

| Username | Password | Role |
|---|---|---|
| `student1` … `student5` | `student123` | Student |
| `employee1` | `employee123` | Employee at Counter 1 |
| `employee2` | `employee123` | Employee at Counter 2 |
| `manager` | `manager123` | Manager: opens/closes the queue, pauses counters, manages staff |

### Try the flow

1. Sign in as `student1` and press **Join queue**; the page shows your ticket and the people ahead.
2. In another browser (or a private window) sign in as `employee1` and press **Call next**; within 3 s the
   student page turns green: "It's your turn! Please go to Counter 1 now."
3. The email appears in the `fake-email` log: `docker compose logs fake-email`.
4. On the employee page press **Start service**, then **Complete**.
5. Sign in as `manager` and press **Close the queue**; a student without a ticket can no longer join.
   Open it again afterwards.

## Tests

```powershell
npm install
npm test                      # unit + EmailPort contract tests (no Docker needed)
docker compose up -d db
npm run test:integration      # all layers against a real PostgreSQL (separate test database)
npm run check:arch            # layer rules (dependency-cruiser)
npm run typecheck
```

## Quality evidence (QA scripts)

With the system running (`docker compose up -d`):

| Command | Scenario | Demo version |
|---|---|---|
| `npm run qa:01` | Performance: k6, 100 sessions, 20 reads/s + 5 writes/s, 10 min | `npm run qa:01 -- --short` (1 min) |
| `npm run qa:02` | Consistency: 1,000 paired calls, 1,000 duplicate joins, 1,000 cancel/call races | `npm run qa:02 -- --rounds 100`; without the tactics: `-- --unsafe`, `-- --unsafe --no-indexes` |
| `npm run qa:03` | Security: 30 negative authorisation cases | (runs in seconds) |
| `npm run qa:04` | Availability: 5-min email outage + 10 API crashes | `npm run qa:04 -- --minutes 1`; without the outbox: `-- --unsafe --part A --minutes 1` |
| `npm run qa:05` | Usability (manual session) | see [qa/qa05-usability/README.md](qa/qa05-usability/README.md) |
| `npm run qa:06:check` | Modifiability (timed provider swap) | see [qa/qa06-modifiability/INSTRUCTIONS.md](qa/qa06-modifiability/INSTRUCTIONS.md) |

Each script resets the queue data, prints a `target | measured | PASS/FAIL` table and saves CSV and
markdown results in `qa/results/`. `npm run report:charts` redraws the report charts from those files.
The `--unsafe` modes restart the API with a tactic switched off and always switch it back on at the end
(ADR-012).

## Folder map

```
api/src/
  domain/        ticket state machine, queue and retry policies, ports (no I/O)
  application/   QueueService, CounterService, AuthService, AdminService
  adapters/      postgres/ repositories, email/ HttpEmailSender, security/ bcrypt
  http/          routes/, authMiddleware, errorHandler, server, startServer (API entry point)
  worker/        notificationWorker, startWorker (worker entry point)
api/public/      login.html, student.html, employee.html, manager.html, app.js, style.css
api/test/        unit/, contract/, integration/
db/              schema.sql, seed.sql
fake-email/      demo email provider (v1)
fake-email-v2/   second provider with a different API (QA-06)
qa/              QA scripts, k6 script, lib/, results/, qa05-usability/, qa06-modifiability/
docs/            design PDF, m3-report.md, adr/, charts/, WHERE-IS-IT.md
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `COOKIE_SECURE` | `false` | `true` adds the Secure flag to the session cookie. **Must be `true` behind HTTPS in any real deployment**; `false` is for the local/LAN demo only (ADR-010). |
| `RETRY_DELAYS_MS` | `5000,15000,30000` | Email retry delays; the last one repeats (ADR-009) |
| `RETRY_GIVE_UP_AFTER_MS` | `900000` | Stop retrying an alert after 15 minutes |
| `QUEUE_SAFETY`, `EMAIL_MODE` | `on`, `outbox` | QA-only switches; never change them except through the QA scripts (ADR-012) |
| `EMAIL_V2_API_KEY` | `demo-key-v2` | Demo key of `fake-email-v2`; a real key belongs in a `.env` file that is never committed |
