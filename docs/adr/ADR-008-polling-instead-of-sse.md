# ADR-008: Short polling every 3 s for the prototype; Server-Sent Events deferred

| Field | Content |
|---|---|
| **ADR number and title** | ADR-008: Short polling every 3 s for the prototype; Server-Sent Events deferred |
| **Status** | Accepted. A **prototype simplification** of ADR-004 (SSE with snapshot fallback). ADR-004 stays the target design for a pilot. |
| **Date and deciders** | 2026-11-30; Mohammed Yasser, Kareem Mohammed |
| **Context** | ADR-004 chose SSE because 100 users polling every 3 s means 33.3 reads/s, above the 20 reads/s in QA-01. SSE needs a stream endpoint, an event bus after commit, reconnect handling and heartbeats, which is significant work for two people. QA-01 was not among the scenarios the team first planned to measure, but it was measured in the end (see below). |
| **Alternatives considered** | **(a) Poll `GET /api/tickets/me` every 3 s (chosen).** Stateless, uses the existing endpoint, survives API restarts with no reconnect logic. Con: more read requests; freshness is at best the poll interval. <br><br> **(b) SSE as in ADR-004.** Push within milliseconds; fewer requests. Con: stream endpoint, event bus, heartbeat and reconnect code; long-lived connections; more to test. <br><br> **(c) Poll every 5 s.** Fewer reads (20 reads/s for 100 users). Con: freshness would be 5 s + latency, over the 5 s target. |
| **Decision** | `student.html` and `employee.html` call their status endpoint every 3 s (`POLL_INTERVAL_MS` in `app.js`). A failed poll keeps the last data on screen with a visible "information may be out of date" label. SSE is deferred. |
| **Rationale** | Measured with k6 (QA-01, 10 minutes each): at the scenario's 20 reads/s + 5 writes/s the p95 read latency was 4.9 ms; at the real polling load of 33.3 reads/s + 5 writes/s it was 5.6 ms, with 0 server errors in 23,003 requests. The extra reads cost almost nothing at this scale, and freshness (3 s + p95 read = 3.01 s) is inside the 5 s target. |
| **Consequences** | **Positive:** simple and robust; no connection state in the API, so a crash/restart (QA-04 Part B) needs no client reconnect logic. <br><br> **Negative / risks:** freshness is about 3 s instead of near-instant, and is calculated (poll interval + p95), not measured per change. Read load grows linearly with users: at about 10x the users, SSE (ADR-004) or a longer interval would be needed. |
