# Where is it?

Quick lookup for the presentation: feature or tactic → file → function.
Every tactic is also tagged in the code; search for the tag (for example `[QA-02]`) to find all places.

## Use cases (request path: route → service → repository)

| Use case | Route (`api/src/http/routes/`) | Service (`api/src/application/`) | Repository / SQL (`api/src/adapters/postgres/`) |
|---|---|---|---|
| FR-01 sign in / out | `authRoutes.ts` `registerAuthRoutes` (`POST /api/auth/login`, `/logout`, `GET /api/auth/me`) | `authService.ts` `login`, `getUserForSession`, `logout` | `userRepository.ts` `findUserByUsername`; `sessionRepository.ts` `createSession`, `findUserBySessionId`, `deleteSession` |
| FR-03 join (idempotent) | `ticketRoutes.ts` `POST /api/tickets` | `queueService.ts` `joinQueue` | `ticketRepository.ts` `findActiveTicketForStudent`, `insertWaitingTicket` |
| FR-04 view my ticket | `ticketRoutes.ts` `GET /api/tickets/me` | `queueService.ts` `getMyTicket` | `ticketRepository.ts` `findActiveTicketForStudent`, `countPeopleAhead` |
| FR-05 cancel (added for QA) | `ticketRoutes.ts` `POST /api/tickets/:id/cancel` | `queueService.ts` `cancelTicket` | `ticketRepository.ts` `cancelWaitingTicket` |
| FR-06 call next | `counterRoutes.ts` `POST /api/counters/:id/call-next` | `counterService.ts` `callNextTicket` | `ticketRepository.ts` `callNextWaitingTicket` |
| FR-07 start / complete | `counterRoutes.ts` `POST /api/tickets/:id/start`, `/complete` | `counterService.ts` `startService`, `completeService` | `ticketRepository.ts` `startCalledTicket`, `completeInServiceTicket` |
| Employee page overview | `counterRoutes.ts` `GET /api/counters/me` | `counterService.ts` `getMyCounterOverview` | `ticketRepository.ts` `findActiveTicketForCounter`, `countWaitingTickets`; `counterRepository.ts` |
| FR-10 email when called | (no route: worker process) | `worker/notificationWorker.ts` `sendPendingAlerts`, `processAlert` | `outboxRepository.ts`; `adapters/email/httpEmailSender.ts` `send` |
| FR-09 open / close entry | `officeRoutes.ts` `PUT /api/office/entry` | `adminService.ts` `setEntryOpen` | `officeRepository.ts` `setEntryOpen` |
| FR-09 pause / activate a counter | `officeRoutes.ts` `PATCH /api/counters/:id` | `adminService.ts` `setCounterActive` | `counterRepository.ts` `setCounterActive` |
| FR-11 assign an employee to a counter | `officeRoutes.ts` `PATCH /api/counters/:id` | `adminService.ts` `assignEmployee` | `counterRepository.ts` `assignEmployee` |
| FR-11 change role | `userRoutes.ts` `PUT /api/users/:id/role` | `adminService.ts` `changeUserRole` | `userRepository.ts` `findUserById`, `updateUserRole` |
| Manager page overview | `officeRoutes.ts` `GET /api/office` | `adminService.ts` `getOfficeOverview` | `listCounters`, `listUsers`, `countWaitingTickets` |

## Domain rules (`api/src/domain/`, no I/O)

| Rule | File | Function |
|---|---|---|
| Allowed ticket transitions | `ticketStateMachine.ts` | `ALLOWED_TRANSITIONS`, `canTransition`, `assertTransition` |
| Which statuses are "active" | `ticketStateMachine.ts` | `isActiveStatus` |
| Entry open / counter can call next | `queuePolicies.ts` | `assertEntryOpen`, `assertCounterCanCallNext` |
| Retry delays and give-up time (ADR-009) | `retryPolicy.ts` | `DEFAULT_RETRY_SETTINGS`, `nextRetryDelayMs`, `shouldGiveUp` |
| Interfaces to the outside world (ports) | `ports.ts` | `TicketRepository`, `OutboxRepository`, `EmailPort`, `SendResult`, ... |

## Tactics

| Tactic | QA | File | Function / place |
|---|---|---|---|
| Row lock `FOR UPDATE SKIP LOCKED` | QA-02 | `adapters/postgres/ticketRepository.ts` | `callNextWaitingTicket` |
| Unique index: one active ticket per student | QA-02 | `db/schema.sql` | `one_active_ticket_per_student`; handled in `ticketRepository.ts` `insertWaitingTicket` |
| Unique index: one active ticket per counter | QA-02 | `db/schema.sql` | `one_active_ticket_per_counter`; handled in `callNextWaitingTicket` |
| Idempotent join | QA-02 | `application/queueService.ts` | `joinQueue` |
| Compare-and-set state changes (`UPDATE ... WHERE status = ...`) | QA-02 | `adapters/postgres/ticketRepository.ts` | `cancelWaitingTicket`, `startCalledTicket`, `completeInServiceTicket` |
| State machine checked by every service | QA-02 | `domain/ticketStateMachine.ts` | `assertTransition` |
| Authenticate + role check on every request | QA-03 | `http/authMiddleware.ts` | `requireRole` |
| CSRF header check | QA-03 | `http/authMiddleware.ts` | `requireCsrfHeader` |
| HttpOnly + SameSite cookie | QA-03 | `http/routes/authRoutes.ts` | `reply.setCookie` in the login route |
| Server-side sessions, expiry, role from DB | QA-03 | `adapters/postgres/sessionRepository.ts` | `findUserBySessionId` |
| Ticket ownership → 404 | QA-03 | `application/queueService.ts` | `cancelTicket` |
| Counter ownership → 403 | QA-03 | `application/counterService.ts` | `requireOwnCounter`, `requireTicketAtMyCounter` |
| Manager-only actions (checked in the route and again in the service) | QA-03 | `application/adminService.ts` | `assertManager` |
| Denials logged without sensitive data | QA-03 | `http/authMiddleware.ts` `logDenial`; `http/errorHandler.ts` | `handleError` (`SERVICE_DENIAL_CODES`) |
| Transactional outbox (alert in same transaction as CALLED) | QA-04 | `adapters/postgres/ticketRepository.ts` | `callNextWaitingTicket` (`INSERT INTO notification_outbox`) |
| Separate worker process | QA-04 | `worker/startWorker.ts`, `docker-compose.yml` | `worker` service |
| Stale-alert check | QA-04 | `worker/notificationWorker.ts` | `isAlertStale` |
| Retry with bounded delay (ADR-009) | QA-04 | `worker/notificationWorker.ts`, `domain/retryPolicy.ts` | `handleFailedSend`, `nextRetryDelayMs` |
| Send timeout | QA-04 | `adapters/email/httpEmailSender.ts` | `send` (`AbortSignal.timeout`) |
| Restart policy + health check | QA-04 | `docker-compose.yml`, `http/server.ts` | `restart: unless-stopped`; `GET /health` |
| Email provider behind a port | QA-06 | `domain/ports.ts`, `adapters/email/httpEmailSender.ts` | `EmailPort`, `HttpEmailSender` |
| Reusable provider contract tests | QA-06 | `api/test/contract/emailPortContract.ts` | `describeEmailPortContract` |
| Layer rules enforced | all | `.dependency-cruiser.js` | `npm run check:arch` |

## Wiring and infrastructure

| What | Where |
|---|---|
| API start: which adapters are used | `api/src/http/startServer.ts` `startServer`, `createTicketRepository` |
| Worker start: outbox + email adapter + retry settings | `api/src/worker/startWorker.ts` `readRetrySettings` |
| Fastify app, plugins, routes | `api/src/http/server.ts` `buildServer` |
| Error format `{ error: { code, message, requestId } }` | `api/src/http/errorHandler.ts` `handleError`, `sendError` |
| Database tables and indexes | `db/schema.sql` |
| Demo accounts and counters | `db/seed.sql` |
| QA-only unsafe adapters (ADR-012) | `api/src/adapters/postgres/naiveTicketRepository.ts`, `inlineEmailTicketRepository.ts` |
| Fake email providers (ADR-011) | `fake-email/server.js`, `fake-email-v2/server.js` |

## Browser pages (`api/public/`, ADR-007)

| What | File | Function |
|---|---|---|
| Every API call (always sends the CSRF header) | `app.js` | `callApi` |
| Login | `login.html`, `app.js` | `initLoginPage` |
| Student page, polling every 3 s (ADR-008) | `student.html`, `app.js` | `initStudentPage`, `refreshMyTicket`, `joinQueue`, `cancelMyTicket` |
| "Out of date" label when a poll fails | `app.js` | `markFresh` |
| Employee page, one changing button | `employee.html`, `app.js` | `initEmployeePage`, `refreshCounter`, `runEmployeeAction` |
| Manager page | `manager.html`, `app.js` | `initManagerPage`, `refreshOffice`, `runManagerAction` |

## Tests

| What | Where | Command |
|---|---|---|
| Unit tests (domain + services with in-memory ports) | `api/test/unit/` | `npm test` |
| Email provider contract tests | `api/test/contract/` | `npm test` |
| Integration tests across all layers on real PostgreSQL | `api/test/integration/` | `npm run test:integration` |
| Layer rules | `.dependency-cruiser.js` | `npm run check:arch` |

## QA scripts (`qa/`)

| Scenario | Script | Main functions |
|---|---|---|
| QA-01 performance | `qa01-performance.ts`, `qa01-load.js` (k6) | `runK6`, `buildRows`; k6: `readMyTicket`, `studentJoinOrCancel`, `employeeServe` |
| QA-02 consistency | `qa02-concurrency.ts` | `runPairedCalls`, `runDuplicateJoins`, `runCancelCallRaces` |
| QA-03 security | `qa03-security.ts` | `CASES`, `databaseFingerprint`, `checkApiLogs` |
| QA-04 availability | `qa04-email-outage.ts` | `runPartA` (`runActionsDuringOutage`, `measureAlertRecovery`), `runPartB` (`runOneCrashTrial`) |
| QA-05 usability (manual) | `qa05-prepare-participant.ts`, `qa05-summary.ts`, `qa05-usability/` | `recordPreviousParticipant`, `prepareQueue` |
| QA-06 modifiability (timed) | `qa06-check.ts`, `qa06-modifiability/` | `changedFiles`, `endToEndWithV2` |
| Shared helpers | `qa/lib/` | `resetQueueData`, `ApiSession`, `startApiInMode`, `crashApiProcess`, `saveResults` |
| Report charts | `make-report-charts.ts` | writes `docs/charts/*.svg` from `qa/results/*.csv` |
