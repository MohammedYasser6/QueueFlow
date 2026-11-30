# QA-03 Security and privacy - 30 negative authorisation cases

Run: 2026-11-29T23:59:25.737Z  
Overall: **PASS**

## Method
- Real API over HTTP (docker compose stack). Setup: student3 joins and is called at counter 1; student1 joins and waits; student2 is the attacker.
- For each case: optional preparation, then a database fingerprint (tickets, roles, outbox and session counts, office settings), then one request, then the fingerprint again.
- A response counts as a leak if it contains another student's ticket id, username or email.
- Afterwards the API log of the run is read: every denial must appear as an access_denied entry with its request id, and no log line may contain a session id, password or email.
- Positive control: the manager changes a role and changes it back, to show the role route itself works.

## Results
| Metric | Target | Measured | Result |
|---|---|---|---|
| Negative cases denied with the expected 401/403/404 | 30 of 30 | 30 of 30 | PASS |
| Responses containing another student's data | 0 | 0 | PASS |
| Unauthorised state changes (database fingerprint changed) | 0 | 0 | PASS |
| Denials found in the API log (by request id) | 28 of 28 | 28 of 28 | PASS |
| Log lines containing a session id, password or email | 0 | 0 | PASS |
| Positive control: manager can change a role (route really works) | - | yes | INFO |
| Group "no identity" | - | 10 of 10 as expected | INFO |
| Group "csrf" | - | 2 of 2 as expected | INFO |
| Group "wrong role" | - | 7 of 7 as expected | INFO |
| Group "role change" | - | 3 of 3 as expected | INFO |
| Group "ticket ownership" | - | 4 of 4 as expected | INFO |
| Group "counter ownership" | - | 4 of 4 as expected | INFO |

## Files
- `qa/results/qa03-2026-11-29T23-59-25.csv`
- `qa/results/qa03-2026-11-29T23-59-25-cases.csv`
