# QueueFlow — Milestone 3 Report

_Draft. The full report (QA results, mapping table, ADRs, test instructions) is written in step 8._

## Scope changes

| Item | Change | Reason |
|---|---|---|
| FR-05 cancel own WAITING ticket | Added to the prototype (it was "Next" in the design). Implemented as a compare-and-set update (`UPDATE ... WHERE status = 'WAITING'`). Cancelling another student's ticket returns 404. | QA-02 needs cancel/call races and QA-03 needs "cancel another student's ticket" as a negative case. |
| FR-02 `GET /api/queue` | Left out of the prototype. | Not one of the six core use cases. The QA-01 load test uses `GET /api/tickets/me` as its read request instead. |
| `GET /api/counters/me` | Added (not in the design's API table). Read-only: the employee's counter, its current ticket and the waiting count. | The employee page needs this to show what to do next. It changes no state. |
