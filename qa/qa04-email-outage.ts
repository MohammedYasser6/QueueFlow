// QA-04 Availability and recoverability (design section 3.3).
// Run:  npm run qa:04                       (Part A 5-minute email outage + Part B 10 API crashes)
//       npm run qa:04 -- --minutes 1        (short outage for a live demo)
//       npm run qa:04 -- --part A | --part B
//       npm run qa:04 -- --unsafe --part A  (email sent INSIDE call-next, no outbox: ADR-003's rejected option)
//       --crash-trials N                    (default 10)
// Queue actions go through the real API over HTTP; SQL is used only to reset and to read outcomes.
import type pg from 'pg';
import { hasFlag, numberOption, textOption } from './lib/qaArgs';
import {
  closeAllActiveTickets,
  countEmailsReceived,
  createQaPool,
  databaseNow,
  resetQueueData,
  setEmailFailMode,
} from './lib/qaDatabase';
import { apiRestartCount, crashApiProcess, NORMAL_MODE, startApiInMode } from './lib/qaDocker';
import { ApiSession, sleep, waitUntilHealthy, type ApiResult } from './lib/qaHttp';
import { check, info, percentile, printResultTable, saveResults, type RawTable, type ResultRow } from './lib/qaReport';

const OUTAGE_MINUTES = numberOption('--minutes', 5);
const PART = textOption('--part', 'both').toUpperCase();
const UNSAFE = hasFlag('--unsafe');
const CRASH_TRIALS = numberOption('--crash-trials', 10);
// Docker doubles its restart delay after each restart and only resets it once the container has
// run for 10 s. A 15 s gap makes every trial an isolated crash (the QA-04 scenario).
// --crash-gap 0 runs the trials back to back to show the crash-loop behaviour instead.
const CRASH_GAP_SECONDS = process.argv.includes('--crash-gap') ? Number(textOption('--crash-gap', '15')) : 15;
const ACTION_COUNT = 100;
const RECOVERY_TARGET_S = 60;

interface Users {
  student1: ApiSession;
  student2: ApiSession;
  student3: ApiSession;
  employee1: ApiSession;
  employee2: ApiSession;
}

// ---------- Part A: 100 scripted queue actions during an email outage ----------

// What the script remembers between actions: the ticket at each counter and student3's ticket.
interface ScriptState {
  counterTicket: Record<number, string | null>;
  student3Ticket: string | null;
}

type Action = { name: string; run: (u: Users, s: ScriptState) => Promise<ApiResult> };

const NO_TICKET: ApiResult = { status: 0, body: { error: 'skipped: no ticket from an earlier failed action' }, ms: 0 };

function callNext(counter: 1 | 2): Action {
  return {
    name: `call-next counter ${counter}`,
    run: async (u, s) => {
      const result = await (counter === 1 ? u.employee1 : u.employee2).callNext(counter);
      s.counterTicket[counter] = result.status === 200 ? result.body.ticket.id : null;
      return result;
    },
  };
}

function serve(step: 'start' | 'complete', counter: 1 | 2): Action {
  return {
    name: `${step} at counter ${counter}`,
    run: async (u, s) => {
      const ticketId = s.counterTicket[counter];
      if (!ticketId) return NO_TICKET;
      const employee = counter === 1 ? u.employee1 : u.employee2;
      return step === 'start' ? employee.start(ticketId) : employee.complete(ticketId);
    },
  };
}

const join = (who: 'student1' | 'student2' | 'student3'): Action => ({
  name: `join ${who}`,
  run: async (u, s) => {
    const result = await u[who].join();
    if (who === 'student3' && result.status < 300) s.student3Ticket = result.body.ticket.id;
    return result;
  },
});

const cancelStudent3: Action = {
  name: 'cancel student3',
  run: async (u, s) => (s.student3Ticket ? u.student3.cancel(s.student3Ticket) : NO_TICKET),
};

const readMyTicket = (who: 'student1' | 'student2'): Action => ({ name: `my ticket ${who}`, run: (u) => u[who].myTicket() });

// 9 cycles of a full service (every alert becomes stale because service starts), then a last
// cycle that leaves both counters with a CALLED ticket (their alerts stay eligible).
function buildActionScript(): Action[] {
  const fullCycle = [join('student1'), join('student2'), callNext(1), callNext(2), serve('start', 1), serve('start', 2), serve('complete', 1), serve('complete', 2), join('student3'), cancelStudent3];
  const lastCycle = [join('student1'), join('student2'), callNext(1), callNext(2), join('student3'), cancelStudent3, readMyTicket('student1'), readMyTicket('student2'), readMyTicket('student1'), readMyTicket('student2')];
  const script: Action[] = [];
  for (let cycle = 0; cycle < ACTION_COUNT / 10 - 1; cycle++) script.push(...fullCycle);
  script.push(...lastCycle);
  return script;
}

async function runActionsDuringOutage(users: Users, outageMs: number) {
  const script = buildActionScript();
  const state: ScriptState = { counterTicket: { 1: null, 2: null }, student3Ticket: null };
  const spacingMs = (outageMs * 0.9) / script.length; // spread over the first 90% of the outage
  const started = Date.now();
  const raw: Array<Array<string | number>> = [];
  let failed = 0;
  let successfulCalls = 0;
  for (let i = 0; i < script.length; i++) {
    await sleep(Math.max(0, started + i * spacingMs - Date.now()));
    const result = await script[i].run(users, state);
    const ok = result.status >= 200 && result.status < 300;
    if (!ok) failed++;
    if (ok && script[i].name.startsWith('call-next')) successfulCalls++;
    raw.push([i + 1, script[i].name, result.status, result.ms.toFixed(1), ok ? '' : JSON.stringify(result.body?.error ?? result.body)]);
  }
  return { failed, successfulCalls, latencies: raw.map((r) => Number(r[3])), raw };
}

// After the provider is back: wait until no alert is PENDING, then read how each one ended.
async function measureAlertRecovery(pool: pg.Pool, recoveredAt: Date) {
  const eligibleSql = `SELECT o.id FROM notification_outbox o JOIN tickets t ON t.id = o.ticket_id
                        WHERE o.status = 'PENDING' AND t.status = 'CALLED' AND t.call_version = o.call_version`;
  const eligibleIds: number[] = (await pool.query(eligibleSql)).rows.map((r) => Number(r.id));
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const pending = (await pool.query(`SELECT count(*)::int AS n FROM notification_outbox WHERE status = 'PENDING'`)).rows[0].n;
    if (pending === 0) break;
    await sleep(500);
  }
  const rows = (
    await pool.query(
      `SELECT id, status, attempts, extract(epoch FROM sent_at - $1::timestamptz) AS seconds_after_recovery
         FROM notification_outbox ORDER BY id`,
      [recoveredAt],
    )
  ).rows;
  const eligible = rows.filter((r) => eligibleIds.includes(Number(r.id)));
  const stale = rows.filter((r) => !eligibleIds.includes(Number(r.id)));
  return {
    totalAlerts: rows.length,
    eligibleCount: eligible.length,
    eligibleSent: eligible.filter((r) => r.status === 'SENT').length,
    secondsToSend: eligible.filter((r) => r.status === 'SENT').map((r) => Number(r.seconds_after_recovery)),
    staleSent: stale.filter((r) => r.status === 'SENT').length,
    staleSuppressed: stale.filter((r) => r.status === 'SUPPRESSED').length,
    stillPending: rows.filter((r) => r.status === 'PENDING').length,
    raw: rows.map((r) => [r.id, eligibleIds.includes(Number(r.id)) ? 'eligible' : 'stale', r.status, r.attempts, r.seconds_after_recovery ?? '']),
  };
}

async function runPartA(pool: pg.Pool, raw: RawTable[]): Promise<ResultRow[]> {
  const outageMs = OUTAGE_MINUTES * 60_000;
  await resetQueueData(pool); // also clears sessions, so sign in afterwards
  const users = await signInUsers();
  await setEmailFailMode(true);
  const outageStart = Date.now();
  console.log(`Part A: email provider DOWN for ${OUTAGE_MINUTES} min; running ${ACTION_COUNT} queue actions ...`);
  const actions = await runActionsDuringOutage(users, outageMs);
  await sleep(Math.max(0, outageStart + outageMs - Date.now()));
  await setEmailFailMode(false);
  const recoveredAt = await databaseNow(pool);
  console.log('Part A: email provider back UP; waiting for alerts ...');
  raw.push({ name: 'outage-actions', header: ['action', 'name', 'http_status', 'ms', 'error'], rows: actions.raw });

  const rows: ResultRow[] = [
    check(`A: queue actions failed during ${OUTAGE_MINUTES}-min email outage`, `0 of ${ACTION_COUNT}`, `${actions.failed} of ${ACTION_COUNT}`, actions.failed === 0),
    info('A: p95 latency of queue actions during outage', `${percentile(actions.latencies, 95).toFixed(1)} ms`),
  ];
  if (UNSAFE) {
    return [...rows, info('A: alert delivery', 'not measured in --unsafe mode (no outbox: email is sent inside call-next)')];
  }
  const alerts = await measureAlertRecovery(pool, recoveredAt);
  const emails = await countEmailsReceived();
  raw.push({ name: 'alerts', header: ['outbox_id', 'kind', 'final_status', 'attempts', 'seconds_after_recovery'], rows: alerts.raw });
  const slowest = alerts.secondsToSend.length ? Math.max(...alerts.secondsToSend) : NaN;
  return [
    ...rows,
    check('A: acknowledged calls without an alert row (lost alerts)', '0', String(actions.successfulCalls - alerts.totalAlerts), actions.successfulCalls === alerts.totalAlerts),
    check('A: eligible alerts sent after recovery', `all ${alerts.eligibleCount}`, `${alerts.eligibleSent} of ${alerts.eligibleCount}`, alerts.eligibleCount > 0 && alerts.eligibleSent === alerts.eligibleCount),
    check('A: slowest eligible alert, recovery -> sent', `<= ${RECOVERY_TARGET_S} s`, `${slowest.toFixed(1)} s`, slowest <= RECOVERY_TARGET_S),
    check('A: stale alerts sent (ticket no longer CALLED)', '0', `${alerts.staleSent} (suppressed: ${alerts.staleSuppressed})`, alerts.staleSent === 0),
    check('A: emails received by provider = eligible alerts', String(alerts.eligibleCount), String(emails), emails === alerts.eligibleCount),
    info('A: alerts still PENDING at the end', String(alerts.stillPending)),
  ];
}

// ---------- Part B: crash the API right after an acknowledged call-next ----------

async function runOneCrashTrial(pool: pg.Pool, users: Users, trial: number) {
  await closeAllActiveTickets(pool);
  await users.student1.join();
  const ack = await users.employee1.callNext(1);
  if (ack.status !== 200) {
    // No acknowledged change, so no crash: counted as a failed trial, never as a fast recovery.
    return [trial, ack.status, '', 'not run', 'no', 'no', 'no call acknowledged'];
  }
  const ticketId: string = ack.body.ticket.id;
  crashApiProcess(); // immediately after the 200 was received
  const recoveryMs = await waitUntilHealthy(90_000, 100);

  const saved = (
    await pool.query(
      `SELECT t.status, t.counter_id, (SELECT count(*)::int FROM notification_outbox o WHERE o.ticket_id = t.id) AS alerts
         FROM tickets t WHERE t.id = $1`,
      [ticketId],
    )
  ).rows[0];
  const preserved = saved?.status === 'CALLED' && saved.counter_id === 1 && saved.alerts === 1;
  const afterRestart = await users.student1.myTicket(); // same session cookie as before the crash
  const sessionOk = afterRestart.status === 200 && afterRestart.body.ticket.id === ticketId;
  return [trial, ack.status, ticketId, recoveryMs === null ? 'timeout' : recoveryMs.toFixed(0), preserved ? 'yes' : 'no', sessionOk ? 'yes' : 'no', saved?.status ?? 'missing'];
}

async function runPartB(pool: pg.Pool, raw: RawTable[]): Promise<ResultRow[]> {
  await resetQueueData(pool); // also clears sessions, so sign in afterwards
  const users = await signInUsers();
  console.log(`Part B: ${CRASH_TRIALS} crashes of the API right after an acknowledged call-next, ${CRASH_GAP_SECONDS} s apart ...`);
  const restartsBefore = apiRestartCount();
  const trials: Array<Array<string | number>> = [];
  for (let trial = 1; trial <= CRASH_TRIALS; trial++) {
    trials.push(await runOneCrashTrial(pool, users, trial));
    if (trial < CRASH_TRIALS) await sleep(CRASH_GAP_SECONDS * 1000);
  }
  const restarts = apiRestartCount() - restartsBefore;
  raw.push({ name: 'crash-trials', header: ['trial', 'ack_status', 'ticket_id', 'ms_until_healthy', 'change_preserved', 'session_still_valid', 'status_in_db'], rows: trials });

  const recoveryTimes = trials.filter((t) => typeof t[3] === 'string' && /^\d+$/.test(t[3])).map((t) => Number(t[3]));
  const notRecovered = CRASH_TRIALS - recoveryTimes.length; // timeouts and trials that never ran
  const lost = trials.filter((t) => t[4] !== 'yes').length;
  const slowest = recoveryTimes.length ? Math.max(...recoveryTimes) / 1000 : NaN;
  return [
    check('B: slowest API recovery after crash (usable again)', `<= ${RECOVERY_TARGET_S} s`, notRecovered ? `${notRecovered} trials without recovery` : `${slowest.toFixed(1)} s`, notRecovered === 0 && slowest <= RECOVERY_TARGET_S),
    info('B: median API recovery after crash', `${(percentile(recoveryTimes, 50) / 1000).toFixed(1)} s`),
    check('B: acknowledged call-next lost after crash', `0 of ${CRASH_TRIALS}`, `${lost} of ${CRASH_TRIALS}`, lost === 0),
    info('B: container restarts done by Docker (proof each crash happened)', `${restarts} for ${CRASH_TRIALS} crashes`),
    info('B: sessions still valid after restart', `${trials.filter((t) => t[5] === 'yes').length} of ${CRASH_TRIALS}`),
  ];
}

// ---------- Running it ----------

// e.g. qa04, qa04-partB, qa04-partB-crash-loop, qa04-unsafe-partA - so runs of different kinds
// never overwrite each other's "-latest" summary.
function fileTagForRun(): string {
  let tag = UNSAFE ? 'qa04-unsafe' : 'qa04';
  if (PART !== 'BOTH') tag += `-part${PART}`;
  if (PART !== 'A' && CRASH_GAP_SECONDS < 10) tag += '-crash-loop';
  return tag;
}

async function signInUsers(): Promise<Users> {
  return {
    student1: await ApiSession.login('student1', 'student123'),
    student2: await ApiSession.login('student2', 'student123'),
    student3: await ApiSession.login('student3', 'student123'),
    employee1: await ApiSession.login('employee1', 'employee123'),
    employee2: await ApiSession.login('employee2', 'employee123'),
  };
}

async function main(): Promise<void> {
  const runA = PART === 'A' || PART === 'BOTH';
  const runB = (PART === 'B' || PART === 'BOTH') && !UNSAFE;
  const modeName = UNSAFE ? 'UNSAFE: email sent inside call-next (no outbox)' : 'normal (outbox + worker)';
  const pool = createQaPool();
  const raw: RawTable[] = [];
  try {
    console.log(`QA-04 availability - mode: ${modeName}`);
    await startApiInMode(UNSAFE ? { queueSafety: 'on', emailMode: 'inline' } : NORMAL_MODE);
    const rows: ResultRow[] = [];
    if (runA) rows.push(...(await runPartA(pool, raw)));
    if (runB) rows.push(...(await runPartB(pool, raw)));

    const title = `QA-04 Availability and recoverability - ${modeName}`;
    printResultTable(title, rows);
    const files = saveResults({
      fileTag: fileTagForRun(),
      title,
      rows,
      method: [
        `Mode: ${modeName}. Real API over HTTP (docker compose stack); worker with the ADR-009 retry delays.`,
        runA ? `Part A: fake-email in FAIL mode (503) for ${OUTAGE_MINUTES} min; ${ACTION_COUNT} scripted queue actions (join, call-next, start, complete, cancel, my-ticket) spread over the first 90% of the outage; the last cycle leaves both counters with a CALLED ticket so 2 alerts stay eligible; then the provider is switched back on and every alert's outcome is read from the outbox.` : '',
        runB ? `Part B: ${CRASH_TRIALS} trials, ${CRASH_GAP_SECONDS} s apart (${CRASH_GAP_SECONDS >= 10 ? 'each an isolated crash: Docker resets its restart delay after 10 s of uptime' : 'back to back: a crash loop, Docker doubles its restart delay each time'}); call-next is acknowledged (200), then the API's Node process is killed with SIGKILL inside the container (a real crash; docker kill would count as a manual stop); recovery = time until /health answers 200; the ticket and its outbox row are then checked in the database and the student's old session cookie is reused.` : '',
      ].filter(Boolean),
      raw,
    });
    console.log(`Saved: ${files.map((f) => `qa/results/${f}`).join(', ')}`);
  } finally {
    await setEmailFailMode(false).catch(() => {});
    await resetQueueData(pool);
    if (UNSAFE) await startApiInMode(NORMAL_MODE);
    await pool.end();
  }
}

main().catch((error) => {
  console.error('QA-04 run failed:', error);
  process.exit(1);
});
