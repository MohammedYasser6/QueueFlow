// QA-02 Reliability and data consistency (design section 3.3).
// Run:  npm run qa:02                      (normal, all tactics on)
//       npm run qa:02 -- --unsafe          (naive repository: no row lock, no compare-and-set)
//       npm run qa:02 -- --unsafe --no-indexes   (also drops the two partial unique indexes)
//       --rounds N   (default 1000)
// Everything goes through the real API over HTTP; SQL is used only to reset and to count.
import type pg from 'pg';
import { hasFlag, numberOption } from './lib/qaArgs';
import { closeAllActiveTickets, createQaPool, resetQueueData } from './lib/qaDatabase';
import { NORMAL_MODE, startApiInMode } from './lib/qaDocker';
import { ApiSession, sleep, type ApiResult } from './lib/qaHttp';
import { check, info, percentile, printResultTable, saveResults, type ResultRow } from './lib/qaReport';

const ROUNDS = numberOption('--rounds', 1000);
const UNSAFE = hasFlag('--unsafe');
const NO_INDEXES = hasFlag('--no-indexes');
const BURST_SIZE = 10;
const RACE_JITTER_MS = 8;
// cancel is the shorter request; starting it 2 ms later gives both sides a fair chance to win.
const CANCEL_HEAD_START_MS = 2;

function randomDelayMs(): number {
  return Math.floor(Math.random() * (RACE_JITTER_MS + 1));
}

interface Users {
  students: ApiSession[];
  employee1: ApiSession;
  employee2: ApiSession;
}

// Every request's status and time, to count server errors and report latency.
const allRequests: Array<{ kind: string; result: ApiResult }> = [];
function track(kind: string, result: ApiResult): ApiResult {
  allRequests.push({ kind, result });
  return result;
}

// ---------- Part A: 1,000 paired call-next on two counters ----------

async function runPairedCalls(pool: pg.Pool, users: Users) {
  let doubleAssignments = 0;
  let notDistinct = 0;
  const raw: Array<Array<string | number>> = [];
  for (let round = 1; round <= ROUNDS; round++) {
    await closeAllActiveTickets(pool);
    await users.students[0].join();
    await users.students[1].join();

    const [first, second] = await Promise.all([
      users.employee1.callNext(1).then((r) => track('call-next', r)),
      users.employee2.callNext(2).then((r) => track('call-next', r)),
    ]);
    const firstId = first.status === 200 ? first.body.ticket.id : '';
    const secondId = second.status === 200 ? second.body.ticket.id : '';
    const calledInDb = (await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE status = 'CALLED'`)).rows[0].n;

    // Same ticket handed to both counters, or both told "you got one" but only one is CALLED in the DB.
    const isDouble = (firstId !== '' && firstId === secondId) || (firstId !== '' && secondId !== '' && calledInDb < 2);
    const isDistinct = firstId !== '' && secondId !== '' && firstId !== secondId && calledInDb === 2;
    if (isDouble) doubleAssignments++;
    if (!isDistinct) notDistinct++;
    raw.push([round, first.status, second.status, firstId, secondId, calledInDb, isDouble ? 1 : 0]);
  }
  return { doubleAssignments, notDistinct, raw };
}

// ---------- Part B: 1,000 repeated joins (100 bursts of 10 at the same moment) ----------

async function runDuplicateJoins(pool: pg.Pool, users: Users) {
  let duplicateActiveTickets = 0;
  let burstsWithDifferentIds = 0;
  const raw: Array<Array<string | number>> = [];
  const bursts = Math.ceil(ROUNDS / BURST_SIZE);
  for (let burst = 1; burst <= bursts; burst++) {
    await closeAllActiveTickets(pool);
    const student = users.students[burst % users.students.length];
    const answers = await Promise.all(
      Array.from({ length: BURST_SIZE }, () => student.join().then((r) => track('join', r))),
    );
    const ids = new Set(answers.filter((a) => a.status === 200 || a.status === 201).map((a) => a.body.ticket.id));
    const active = (
      await pool.query(
        `SELECT count(*)::int AS n FROM tickets t JOIN users u ON u.id = t.student_id
          WHERE u.username = $1 AND t.status IN ('WAITING', 'CALLED', 'IN_SERVICE')`,
        [student.username],
      )
    ).rows[0].n;

    duplicateActiveTickets += Math.max(0, active - 1);
    if (ids.size > 1) burstsWithDifferentIds++;
    const statuses = answers.map((a) => a.status).join(' ');
    raw.push([burst, student.username, statuses, ids.size, active]);
  }
  return { duplicateActiveTickets, burstsWithDifferentIds, raw };
}

// ---------- Part C: 1,000 cancel/call races ----------

async function runCancelCallRaces(pool: pg.Pool, users: Users) {
  let invalidCommitted = 0;
  let bothSucceeded = 0;
  const outcomes = { canceledFirst: 0, calledFirst: 0, other: 0 };
  const raw: Array<Array<string | number>> = [];
  const student = users.students[0];
  for (let round = 1; round <= ROUNDS; round++) {
    await closeAllActiveTickets(pool);
    const ticketId: string = (await student.join()).body.ticket.id;

    // Sent at exactly the same moment, one side would almost always win (call-next does extra reads
    // before its row lock). A random 0-8 ms delay on EACH side makes both orders and real overlaps happen.
    const cancelDelayMs = CANCEL_HEAD_START_MS + randomDelayMs();
    const callDelayMs = randomDelayMs();
    const [cancel, call] = await Promise.all([
      sleep(cancelDelayMs).then(() => student.cancel(ticketId)).then((r) => track('cancel', r)),
      sleep(callDelayMs).then(() => users.employee1.callNext(1)).then((r) => track('call-next', r)),
    ]);
    const row = (
      await pool.query(
        `SELECT status, called_at IS NOT NULL AS was_called, canceled_at IS NOT NULL AS was_canceled,
                (SELECT count(*)::int FROM notification_outbox o WHERE o.ticket_id = t.id) AS alerts
           FROM tickets t WHERE id = $1`,
        [ticketId],
      )
    ).rows[0];

    // [QA-02] A committed state is invalid if the ticket was both called and canceled, or a
    // canceled ticket produced a "your turn" alert, or it ended in any other status.
    const invalid =
      (row.was_called && row.was_canceled) ||
      (row.status === 'CANCELED' && row.alerts > 0) ||
      !['CANCELED', 'CALLED'].includes(row.status);
    const callGotIt = call.status === 200 && call.body.ticket.id === ticketId;
    if (invalid) invalidCommitted++;
    if (cancel.status === 200 && callGotIt) bothSucceeded++;
    if (cancel.status === 200 && call.status === 204) outcomes.canceledFirst++;
    else if (cancel.status === 409 && callGotIt) outcomes.calledFirst++;
    else outcomes.other++;
    raw.push([round, cancelDelayMs, callDelayMs, cancel.status, call.status, row.status, row.was_called ? 1 : 0, row.was_canceled ? 1 : 0, row.alerts, invalid ? 1 : 0]);
  }
  return { invalidCommitted, bothSucceeded, outcomes, raw };
}

// ---------- Running it ----------

// Must match db/schema.sql exactly; used to restore after --no-indexes.
const UNIQUE_INDEXES_SQL = `
  CREATE UNIQUE INDEX IF NOT EXISTS one_active_ticket_per_student
    ON tickets (student_id) WHERE status IN ('WAITING', 'CALLED', 'IN_SERVICE');
  CREATE UNIQUE INDEX IF NOT EXISTS one_active_ticket_per_counter
    ON tickets (counter_id) WHERE status IN ('CALLED', 'IN_SERVICE');`;

async function signInUsers(): Promise<Users> {
  const students = [];
  for (let n = 1; n <= 5; n++) {
    students.push(await ApiSession.login(`student${n}`, 'student123'));
  }
  return {
    students,
    employee1: await ApiSession.login('employee1', 'employee123'),
    employee2: await ApiSession.login('employee2', 'employee123'),
  };
}

function latencyRows(): ResultRow[] {
  const kinds = [...new Set(allRequests.map((r) => r.kind))];
  return kinds.map((kind) => {
    const times = allRequests.filter((r) => r.kind === kind).map((r) => r.result.ms);
    return info(`p95 latency of ${kind} (${times.length} requests)`, `${percentile(times, 95).toFixed(1)} ms`);
  });
}

function buildRows(a: Awaited<ReturnType<typeof runPairedCalls>>, b: Awaited<ReturnType<typeof runDuplicateJoins>>, c: Awaited<ReturnType<typeof runCancelCallRaces>>): ResultRow[] {
  const serverErrors = allRequests.filter((r) => r.result.status >= 500 || r.result.status === 0).length;
  const bursts = Math.ceil(ROUNDS / BURST_SIZE);
  return [
    check(`A: double assignments (${ROUNDS} paired call-next)`, '0', String(a.doubleAssignments), a.doubleAssignments === 0),
    check('A: rounds where 2 waiting tickets did not go to 2 counters', '0', String(a.notDistinct), a.notDistinct === 0),
    check(`B: duplicate active tickets (${bursts * BURST_SIZE} repeated joins)`, '0', String(b.duplicateActiveTickets), b.duplicateActiveTickets === 0),
    check(`B: join bursts answered with different ticket ids (of ${bursts})`, '0', String(b.burstsWithDifferentIds), b.burstsWithDifferentIds === 0),
    check(`C: invalid committed transitions (${ROUNDS} cancel/call races)`, '0', String(c.invalidCommitted), c.invalidCommitted === 0),
    check('C: races where both cancel and call-next succeeded', '0', String(c.bothSucceeded), c.bothSucceeded === 0),
    info('C: race outcomes', `cancel won ${c.outcomes.canceledFirst}, call won ${c.outcomes.calledFirst}, other ${c.outcomes.other}`),
    check(`Server errors (5xx / no answer) of ${allRequests.length} measured requests`, '0', String(serverErrors), serverErrors === 0),
    ...latencyRows(),
  ];
}

async function main(): Promise<void> {
  if (NO_INDEXES && !UNSAFE) throw new Error('--no-indexes is only allowed together with --unsafe');
  const modeName = !UNSAFE ? 'normal (all QA-02 tactics on)' : NO_INDEXES ? 'UNSAFE: naive repository, unique indexes dropped' : 'UNSAFE: naive repository, unique indexes kept';
  const pool = createQaPool();
  const started = Date.now();
  try {
    console.log(`QA-02 consistency - mode: ${modeName}, ${ROUNDS} rounds per part`);
    await startApiInMode(UNSAFE ? { queueSafety: 'off', emailMode: 'outbox' } : NORMAL_MODE);
    await resetQueueData(pool);
    if (NO_INDEXES) await pool.query(`DROP INDEX one_active_ticket_per_student; DROP INDEX one_active_ticket_per_counter;`);
    const users = await signInUsers();

    console.log('Part A: paired call-next ...');
    const a = await runPairedCalls(pool, users);
    console.log('Part B: duplicate joins ...');
    const b = await runDuplicateJoins(pool, users);
    console.log('Part C: cancel/call races ...');
    const c = await runCancelCallRaces(pool, users);

    const rows = [...buildRows(a, b, c), info('Run time', `${((Date.now() - started) / 1000).toFixed(0)} s`)];
    const title = `QA-02 Reliability and data consistency - ${modeName}`;
    printResultTable(title, rows);
    const files = saveResults({
      fileTag: !UNSAFE ? 'qa02' : NO_INDEXES ? 'qa02-unsafe-no-indexes' : 'qa02-unsafe',
      title,
      rows,
      method: [
        `Mode: ${modeName}. Real API over HTTP (docker compose stack); SQL only for reset and counting.`,
        `Part A: ${ROUNDS} rounds; 2 students join, then both counters call next at the same moment.`,
        `Part B: ${Math.ceil(ROUNDS / BURST_SIZE)} bursts of ${BURST_SIZE} simultaneous joins by the same student.`,
        `Part C: ${ROUNDS} rounds; a student's cancel and a counter's call-next are sent together, each after its own random 0-${RACE_JITTER_MS} ms delay (cancel +${CANCEL_HEAD_START_MS} ms because it is the shorter request), so both orders and real overlaps occur.`,
        'Between rounds all active tickets are closed by SQL (not measured).',
      ],
      raw: [
        { name: 'paired-calls', header: ['round', 'status_counter1', 'status_counter2', 'ticket_counter1', 'ticket_counter2', 'called_in_db', 'double_assignment'], rows: a.raw },
        { name: 'duplicate-joins', header: ['burst', 'student', 'statuses', 'distinct_ticket_ids', 'active_tickets_in_db'], rows: b.raw },
        { name: 'cancel-call-races', header: ['round', 'cancel_delay_ms', 'call_delay_ms', 'cancel_status', 'call_status', 'final_status', 'was_called', 'was_canceled', 'alerts', 'invalid'], rows: c.raw },
      ],
    });
    console.log(`Saved: ${files.map((f) => `qa/results/${f}`).join(', ')}`);
  } finally {
    await resetQueueData(pool);
    if (NO_INDEXES) await pool.query(UNIQUE_INDEXES_SQL);
    if (UNSAFE) await startApiInMode(NORMAL_MODE);
    await pool.end();
  }
}

main().catch((error) => {
  console.error('QA-02 run failed:', error);
  process.exit(1);
});
