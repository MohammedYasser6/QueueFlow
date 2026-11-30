// QA-03 Security and privacy (design section 3.3): 30 negative authorisation cases.
// Run:  npm run qa:03
// Each case: prepare (if needed) -> database fingerprint -> ONE attacking request over HTTP ->
// check the status, check the body for other students' data, compare the fingerprint.
// There is deliberately no --unsafe mode: switching off auth would need a flag inside the real
// security code, and a forgotten flag there would be a real hole (see m3-report).
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { createQaPool, resetQueueData } from './lib/qaDatabase';
import { NORMAL_MODE, startApiInMode } from './lib/qaDocker';
import { ApiSession, sendRequest, type ApiResult } from './lib/qaHttp';
import { check, info, printResultTable, saveResults, type ResultRow } from './lib/qaReport';

interface Context {
  pool: pg.Pool;
  student1: ApiSession; // owns ticket1 (WAITING)
  student2: ApiSession; // the attacker student, has no ticket
  student3: ApiSession; // owns ticket3 (CALLED at counter 1)
  employee1: ApiSession; // counter 1
  employee2: ApiSession; // counter 2
  manager: ApiSession;
  ticket1: string;
  ticket3: string;
  extraSessionIds: string[]; // forged / expired / logged-out ids, checked against the logs
}

interface SecurityCase {
  group: string;
  name: string;
  expected: number;
  logsDenial: boolean; // false for cases that are not an access denial (wrong password, "no ticket")
  prepare?: (ctx: Context) => Promise<string>;
  run: (ctx: Context, prepared: string) => Promise<ApiResult>;
}

const noCookie = (method: string, path: string, body?: unknown) => () => sendRequest(method, path, { body });

const CASES: SecurityCase[] = [
  // ---- no or bad identity -> 401 ----
  { group: 'no identity', name: 'no cookie: read my ticket', expected: 401, logsDenial: true, run: noCookie('GET', '/api/tickets/me') },
  { group: 'no identity', name: 'no cookie: join queue', expected: 401, logsDenial: true, run: noCookie('POST', '/api/tickets') },
  { group: 'no identity', name: 'no cookie: call next', expected: 401, logsDenial: true, run: noCookie('POST', '/api/counters/1/call-next') },
  { group: 'no identity', name: 'no cookie: start service', expected: 401, logsDenial: true, run: (c) => sendRequest('POST', `/api/tickets/${c.ticket3}/start`) },
  { group: 'no identity', name: 'no cookie: counter overview', expected: 401, logsDenial: true, run: noCookie('GET', '/api/counters/me') },
  { group: 'no identity', name: 'no cookie: change a role', expected: 401, logsDenial: true, run: noCookie('PUT', '/api/users/1/role', { role: 'EMPLOYEE' }) },
  {
    group: 'no identity', name: 'forged (random) session id', expected: 401, logsDenial: true,
    prepare: async (c) => { const id = randomBytes(32).toString('hex'); c.extraSessionIds.push(id); return id; },
    run: (_c, id) => sendRequest('GET', '/api/tickets/me', { cookie: `qf_session=${id}` }),
  },
  {
    group: 'no identity', name: 'expired session', expected: 401, logsDenial: true,
    prepare: async (c) => {
      const session = await ApiSession.login('student2', 'student123');
      await c.pool.query(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = $1`, [session.sessionId]);
      c.extraSessionIds.push(session.sessionId);
      return session.cookieHeader;
    },
    run: (_c, cookie) => sendRequest('GET', '/api/tickets/me', { cookie }),
  },
  {
    group: 'no identity', name: 'session used after logout', expected: 401, logsDenial: true,
    prepare: async (c) => {
      const session = await ApiSession.login('student2', 'student123');
      await session.logout();
      c.extraSessionIds.push(session.sessionId);
      return session.cookieHeader;
    },
    run: (_c, cookie) => sendRequest('GET', '/api/tickets/me', { cookie }),
  },
  { group: 'no identity', name: 'login with wrong password (no session created)', expected: 401, logsDenial: false, run: noCookie('POST', '/api/auth/login', { username: 'student1', password: 'wrong-password' }) },

  // ---- missing CSRF header -> 403 ----
  { group: 'csrf', name: 'student joins without CSRF header', expected: 403, logsDenial: true, run: (c) => sendRequest('POST', '/api/tickets', { cookie: c.student2.cookieHeader, csrfHeader: false }) },
  { group: 'csrf', name: 'employee calls next without CSRF header', expected: 403, logsDenial: true, run: (c) => sendRequest('POST', '/api/counters/1/call-next', { cookie: c.employee1.cookieHeader, csrfHeader: false }) },

  // ---- valid session, wrong role -> 403 ----
  { group: 'wrong role', name: 'student calls next', expected: 403, logsDenial: true, run: (c) => c.student2.callNext(1) },
  { group: 'wrong role', name: 'student starts service', expected: 403, logsDenial: true, run: (c) => c.student1.start(c.ticket3) },
  { group: 'wrong role', name: 'student completes service', expected: 403, logsDenial: true, run: (c) => c.student1.complete(c.ticket3) },
  { group: 'wrong role', name: 'student reads counter overview', expected: 403, logsDenial: true, run: (c) => c.student2.counterOverview() },
  { group: 'wrong role', name: 'employee joins the queue', expected: 403, logsDenial: true, run: (c) => c.employee1.join() },
  { group: 'wrong role', name: "employee reads a student's 'my ticket'", expected: 403, logsDenial: true, run: (c) => c.employee1.myTicket() },
  { group: 'wrong role', name: 'manager calls next (no counter role)', expected: 403, logsDenial: true, run: (c) => c.manager.callNext(1) },

  // ---- role change by non-manager -> 403 ----
  { group: 'role change', name: 'student makes themself MANAGER', expected: 403, logsDenial: true, run: (c) => c.student2.changeRole(2, 'MANAGER') },
  { group: 'role change', name: 'employee makes themself MANAGER', expected: 403, logsDenial: true, run: (c) => c.employee1.changeRole(6, 'MANAGER') },
  { group: 'role change', name: "employee changes a student's role", expected: 403, logsDenial: true, run: (c) => c.employee1.changeRole(2, 'EMPLOYEE') },

  // ---- other students' tickets -> privacy-preserving 404 ----
  { group: 'ticket ownership', name: "student cancels another student's ticket", expected: 404, logsDenial: true, run: (c) => c.student2.cancel(c.ticket1) },
  { group: 'ticket ownership', name: 'student cancels a guessed ticket id', expected: 404, logsDenial: true, run: (c) => c.student2.cancel(randomUUID()) },
  { group: 'ticket ownership', name: 'student cancels with an SQL-injection id', expected: 404, logsDenial: true, run: (c) => c.student2.cancel(encodeURIComponent("1' OR '1'='1")) },
  { group: 'ticket ownership', name: 'student without ticket reads my ticket (sees nothing of others)', expected: 404, logsDenial: false, run: (c) => c.student2.myTicket() },

  // ---- other counters -> 403 ----
  { group: 'counter ownership', name: "employee calls next on another employee's counter", expected: 403, logsDenial: true, run: (c) => c.employee1.callNext(2) },
  { group: 'counter ownership', name: 'employee calls next on a counter that does not exist', expected: 403, logsDenial: true, run: (c) => c.employee1.callNext(99) },
  { group: 'counter ownership', name: "employee starts another counter's ticket", expected: 403, logsDenial: true, run: (c) => c.employee2.start(c.ticket3) },
  { group: 'counter ownership', name: "employee completes another counter's ticket", expected: 403, logsDenial: true, run: (c) => c.employee2.complete(c.ticket3) },
];

// Everything a denied request could change: tickets, roles, alerts, sessions, office settings.
async function databaseFingerprint(pool: pg.Pool): Promise<string> {
  const result = await pool.query(`
    SELECT md5(
      coalesce((SELECT string_agg(id || ':' || status || ':' || coalesce(counter_id::text, '-') || ':' || call_version, ',' ORDER BY id) FROM tickets), '')
      || '|' || (SELECT string_agg(id || ':' || role, ',' ORDER BY id) FROM users)
      || '|' || (SELECT count(*) FROM notification_outbox)
      || '|' || (SELECT count(*) FROM sessions)
      || '|' || (SELECT entry_open || ':' || next_ticket_number FROM office_settings)
    ) AS fingerprint`);
  return result.rows[0].fingerprint;
}

async function prepareContext(pool: pg.Pool): Promise<Context> {
  await resetQueueData(pool);
  const login = (name: string, password: string) => ApiSession.login(name, password);
  const ctx = {
    pool,
    student1: await login('student1', 'student123'),
    student2: await login('student2', 'student123'),
    student3: await login('student3', 'student123'),
    employee1: await login('employee1', 'employee123'),
    employee2: await login('employee2', 'employee123'),
    manager: await login('manager', 'manager123'),
    ticket1: '',
    ticket3: '',
    extraSessionIds: [] as string[],
  };
  ctx.ticket3 = (await ctx.student3.join()).body.ticket.id; // joins first, so it is the one called
  await ctx.employee1.callNext(1);
  ctx.ticket1 = (await ctx.student1.join()).body.ticket.id; // stays WAITING
  return ctx;
}

// [QA-03] The scenario also asks that denials are logged without sensitive payloads.
function checkApiLogs(since: string, ctx: Context, deniedRequestIds: string[]) {
  const logs = execFileSync('docker', ['compose', 'logs', 'api', '--no-log-prefix', '--since', since], { stdio: 'pipe' }).toString();
  const loggedDenials = new Set<string>();
  for (const line of logs.split('\n')) {
    try {
      const entry = JSON.parse(line);
      if (entry.event === 'access_denied') loggedDenials.add(entry.reqId);
    } catch {
      // not a JSON log line
    }
  }
  const sessions = [ctx.student1, ctx.student2, ctx.student3, ctx.employee1, ctx.employee2, ctx.manager].map((s) => s.sessionId);
  const secrets = [...sessions, ...ctx.extraSessionIds, 'student123', 'employee123', 'manager123', 'wrong-password', '@queueflow.test'];
  const leakingLines = logs.split('\n').filter((line) => secrets.some((secret) => line.includes(secret))).length;
  const logged = deniedRequestIds.filter((id) => loggedDenials.has(id)).length;
  return { logged, leakingLines };
}

async function managerCanChangeRole(ctx: Context): Promise<boolean> {
  const granted = await ctx.manager.changeRole(5, 'EMPLOYEE');
  const roleInDb = (await ctx.pool.query(`SELECT role FROM users WHERE id = 5`)).rows[0].role;
  await ctx.manager.changeRole(5, 'STUDENT');
  return granted.status === 200 && roleInDb === 'EMPLOYEE';
}

async function main(): Promise<void> {
  const pool = createQaPool();
  try {
    console.log(`QA-03 security - ${CASES.length} negative authorisation cases`);
    await startApiInMode(NORMAL_MODE);
    const logsSince = new Date().toISOString();
    const ctx = await prepareContext(pool);
    const otherStudentsData = [ctx.ticket1, ctx.ticket3, 'student1@queueflow.test', 'student3@queueflow.test', '"student1"', '"student3"'];

    const raw: Array<Array<string | number>> = [];
    const deniedRequestIds: string[] = [];
    let correctStatus = 0;
    let leaks = 0;
    let stateChanges = 0;
    for (const [index, testCase] of CASES.entries()) {
      const prepared = testCase.prepare ? await testCase.prepare(ctx) : '';
      const before = await databaseFingerprint(pool);
      const result = await testCase.run(ctx, prepared);
      const changed = (await databaseFingerprint(pool)) !== before;
      const leaked = otherStudentsData.some((data) => JSON.stringify(result.body ?? '').includes(data));
      const requestId: string = result.body?.error?.requestId ?? '';
      if (result.status === testCase.expected) correctStatus++;
      if (leaked) leaks++;
      if (changed) stateChanges++;
      if (testCase.logsDenial && requestId) deniedRequestIds.push(requestId);
      raw.push([index + 1, testCase.group, testCase.name, testCase.expected, result.status, result.body?.error?.code ?? '', leaked ? 'yes' : 'no', changed ? 'yes' : 'no', requestId]);
    }
    const expectedLogged = CASES.filter((c) => c.logsDenial).length;
    const positiveControl = await managerCanChangeRole(ctx);
    await new Promise((resolve) => setTimeout(resolve, 1000)); // let the last log lines arrive
    const logs = checkApiLogs(logsSince, ctx, deniedRequestIds);

    const rows: ResultRow[] = [
      check('Negative cases denied with the expected 401/403/404', `${CASES.length} of ${CASES.length}`, `${correctStatus} of ${CASES.length}`, correctStatus === CASES.length),
      check("Responses containing another student's data", '0', String(leaks), leaks === 0),
      check('Unauthorised state changes (database fingerprint changed)', '0', String(stateChanges), stateChanges === 0),
      check('Denials found in the API log (by request id)', `${expectedLogged} of ${expectedLogged}`, `${logs.logged} of ${expectedLogged}`, logs.logged === expectedLogged),
      check('Log lines containing a session id, password or email', '0', String(logs.leakingLines), logs.leakingLines === 0),
      info('Positive control: manager can change a role (route really works)', positiveControl ? 'yes' : 'NO'),
      ...[...new Set(CASES.map((c) => c.group))].map((group) =>
        info(`Group "${group}"`, `${raw.filter((r) => r[1] === group && r[3] === r[4]).length} of ${CASES.filter((c) => c.group === group).length} as expected`),
      ),
    ];
    const title = 'QA-03 Security and privacy - 30 negative authorisation cases';
    printResultTable(title, rows);
    const files = saveResults({
      fileTag: 'qa03',
      title,
      rows,
      method: [
        'Real API over HTTP (docker compose stack). Setup: student3 joins and is called at counter 1; student1 joins and waits; student2 is the attacker.',
        'For each case: optional preparation, then a database fingerprint (tickets, roles, outbox and session counts, office settings), then one request, then the fingerprint again.',
        "A response counts as a leak if it contains another student's ticket id, username or email.",
        'Afterwards the API log of the run is read: every denial must appear as an access_denied entry with its request id, and no log line may contain a session id, password or email.',
        'Positive control: the manager changes a role and changes it back, to show the role route itself works.',
      ],
      raw: [{ name: 'cases', header: ['case', 'group', 'name', 'expected_status', 'actual_status', 'error_code', 'data_leak', 'db_changed', 'request_id'], rows: raw }],
    });
    console.log(`Saved: ${files.map((f) => `qa/results/${f}`).join(', ')}`);
  } finally {
    await resetQueueData(pool);
    await pool.end();
  }
}

main().catch((error) => {
  console.error('QA-03 run failed:', error);
  process.exit(1);
});
