# QA-06 Modifiability exercise: replace the email provider

**Scenario (design section 3.3):** a maintainer familiar with the codebase replaces the email provider
with a second provider that has a different API.
**Target:** done within **4 working hours**, with **no change to queue-ordering or ticket-state code**,
and the existing notification contract checks and queue regression checks still pass.

Two people: the **developer** does the work; the **timekeeper** keeps `timing-log.md` and does not help
with the code. The developer may read any file and documentation, but should not get help from someone who
already solved it.

## 1. Before you start (timekeeper)

```powershell
docker compose up -d
git status
```
`git status` must show a clean working tree. Then:

```powershell
git checkout -b qa06-provider-swap
git rev-parse HEAD
```
Write the commit id into `timing-log.md` as the **start commit**. Copy `timing-log-template.md` to
`timing-log.md` first. Write the **start time** when the developer opens this file.

## 2. The task (developer)

Read `PROVIDER-V2-API.md`. Then make the notification worker send its "your turn" emails through the
**v2 provider** instead of fake-email (v1), selectable by configuration:

1. **Adapter:** create `api/src/adapters/email/emailV2Sender.ts` with a class that implements the existing
   `EmailPort` interface (`api/src/domain/ports.ts`). It must map the provider's answers to the three
   outcomes `ACCEPTED`, `RETRYABLE_FAILURE`, `PERMANENT_FAILURE`, and must never throw on network errors
   or timeouts. Look at `httpEmailSender.ts` to see how v1 does it.
2. **Contract test:** create `api/test/contract/emailV2Sender.contract.test.ts` that runs the same contract
   as v1: call `describeEmailPortContract(...)` from `emailPortContract.ts`, with a small simulator of
   the **v2** API (see `fakeEmailSimulator.ts` for how the v1 simulator works).
3. **Configuration:** in `api/src/worker/startWorker.ts`, choose the sender from the environment variable
   `EMAIL_PROVIDER` (`v1` = current default, `v2` = new provider). In `docker-compose.yml`, give the
   `worker` service:
   ```yaml
   EMAIL_PROVIDER: ${EMAIL_PROVIDER:-v1}
   EMAIL_V2_URL: http://fake-email-v2:4001
   EMAIL_V2_API_KEY: ${EMAIL_V2_API_KEY:-demo-key-v2}
   ```
   and add `fake-email-v2` to the worker's `depends_on`.

### Rules

- Do **not** change anything under `api/src/domain/` (this includes the `EmailPort` interface).
- Do **not** change `api/src/application/queueService.ts`, `api/src/application/counterService.ts`,
  `api/src/adapters/postgres/ticketRepository.ts` or `db/`. That is the queue-ordering and ticket-state code.
- Do not change the existing tests to make them pass.
- Commit your work on the branch with your own git account.

## 3. When you think you are done (developer + timekeeper)

The timekeeper writes the **end time** and fills in the total working time (minus breaks). Then run:

```powershell
npm run qa:06:check -- --since <start commit>
```

It checks: the forbidden files are unchanged, the adapter and its contract test exist, `npm test` and
`npm run check:arch` pass, and **end to end** (worker restarted with `EMAIL_PROVIDER=v2`, one call-next,
one email at fake-email-v2). It also reads the working time from `timing-log.md`.

Finally, the queue regression check (the scenario requires the existing queue checks to still pass):

```powershell
npm run qa:02
```

It must still PASS. Write both results in `timing-log.md`, commit `timing-log.md` and the files in
`qa/results/`, and merge the branch.

## Honest results

If the check fails or the time is over 4 hours, that is the result: record it as it is and note why
(what was hard, what took the time). Do not fix files after the clock has stopped and report the old time.
