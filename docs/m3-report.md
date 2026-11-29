# QueueFlow — Milestone 3 Report

_Draft. The full report (QA results, mapping table, ADRs, test instructions) is written in step 8._

## Scope changes

| Item | Change | Reason |
|---|---|---|
| FR-05 cancel own WAITING ticket | Added to the prototype (it was "Next" in the design). Implemented as a compare-and-set update (`UPDATE ... WHERE status = 'WAITING'`). Cancelling another student's ticket returns 404. | QA-02 needs cancel/call races and QA-03 needs "cancel another student's ticket" as a negative case. |
| FR-02 `GET /api/queue` | Left out of the prototype. | Not one of the six core use cases. The QA-01 load test uses `GET /api/tickets/me` as its read request instead. |
| `GET /api/counters/me` | Added (not in the design's API table). Read-only: the employee's counter, its current ticket and the waiting count. | The employee page needs this to show what to do next. It changes no state. |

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

### Measured result

_To be filled in by `npm run qa:04` in step 6. Only measured numbers will be reported here._
