# QA-02 Reliability and data consistency - normal (all QA-02 tactics on)

Run: 2026-11-29T23:31:38.148Z  
Overall: **PASS**

## Method
- Mode: normal (all QA-02 tactics on). Real API over HTTP (docker compose stack); SQL only for reset and counting.
- Part A: 1000 rounds; 2 students join, then both counters call next at the same moment.
- Part B: 100 bursts of 10 simultaneous joins by the same student.
- Part C: 1000 rounds; a student's cancel and a counter's call-next are sent together, each after its own random 0-8 ms delay (cancel +2 ms because it is the shorter request), so both orders and real overlaps occur.
- Between rounds all active tickets are closed by SQL (not measured).

## Results
| Metric | Target | Measured | Result |
|---|---|---|---|
| A: double assignments (1000 paired call-next) | 0 | 0 | PASS |
| A: rounds where 2 waiting tickets did not go to 2 counters | 0 | 0 | PASS |
| B: duplicate active tickets (1000 repeated joins) | 0 | 0 | PASS |
| B: join bursts answered with different ticket ids (of 100) | 0 | 0 | PASS |
| C: invalid committed transitions (1000 cancel/call races) | 0 | 0 | PASS |
| C: races where both cancel and call-next succeeded | 0 | 0 | PASS |
| C: race outcomes | - | cancel won 658, call won 342, other 0 | INFO |
| Server errors (5xx / no answer) of 5000 measured requests | 0 | 0 | PASS |
| p95 latency of call-next (3000 requests) | - | 28.7 ms | INFO |
| p95 latency of join (1000 requests) | - | 43.7 ms | INFO |
| p95 latency of cancel (1000 requests) | - | 27.3 ms | INFO |
| Run time | - | 127 s | INFO |

## Files
- `qa/results/qa02-2026-11-29T23-31-38.csv`
- `qa/results/qa02-2026-11-29T23-31-38-paired-calls.csv`
- `qa/results/qa02-2026-11-29T23-31-38-duplicate-joins.csv`
- `qa/results/qa02-2026-11-29T23-31-38-cancel-call-races.csv`
