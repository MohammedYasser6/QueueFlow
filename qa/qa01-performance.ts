// QA-01 Performance and status freshness (design section 3.3), using k6 in a Docker container.
// Run:  npm run qa:01                          (10 minutes: 20 reads/s + up to 5 writes/s, 100 sessions)
//       npm run qa:01 -- --short               (1 minute, for a live demo)
//       npm run qa:01 -- --realistic-polling   (reads = 100 students polling every 3 s = 33.3 reads/s)
// The read request is GET /api/tickets/me (FR-02 GET /api/queue is not in the prototype).
// Freshness is CALCULATED as poll interval (3 s, ADR-008) + p95 read latency, not measured per change.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type pg from 'pg';
import { hasFlag } from './lib/qaArgs';
import { createQaPool, resetQueueData } from './lib/qaDatabase';
import { NORMAL_MODE, startApiInMode } from './lib/qaDocker';
import { check, info, printResultTable, saveResults, type ResultRow } from './lib/qaReport';

const SHORT = hasFlag('--short');
const REALISTIC_POLLING = hasFlag('--realistic-polling');
const DURATION = SHORT ? '1m' : '10m';
const K6_IMAGE = 'grafana/k6:1.0.0';
const LOAD_STUDENTS = 100;
const POLL_INTERVAL_S = 3; // ADR-008
const QA_FOLDER = path.resolve(import.meta.dirname);
const SUMMARY_FILE = path.join(QA_FOLDER, 'results', 'qa01-k6-summary.tmp');

// QA-only accounts loadstudent001..100 with the same password hash as the demo students.
async function addLoadStudents(pool: pg.Pool): Promise<void> {
  await pool.query(
    `INSERT INTO users (username, email, password_hash, role)
     SELECT 'loadstudent' || lpad(n::text, 3, '0'), 'loadstudent' || n || '@queueflow.test',
            (SELECT password_hash FROM users WHERE username = 'student1'), 'STUDENT'
       FROM generate_series(1, $1::int) AS n
     ON CONFLICT (username) DO NOTHING`,
    [LOAD_STUDENTS],
  );
}

async function removeLoadStudents(pool: pg.Pool): Promise<void> {
  await resetQueueData(pool); // removes their tickets, alerts and sessions first
  await pool.query(`DELETE FROM users WHERE username LIKE 'loadstudent%'`);
}

function composeNetworkName(): string {
  const apiContainer = execFileSync('docker', ['compose', 'ps', '-q', 'api'], { stdio: 'pipe' }).toString().trim();
  const networks = execFileSync('docker', ['inspect', '-f', '{{range $name, $net := .NetworkSettings.Networks}}{{$name}} {{end}}', apiContainer], { stdio: 'pipe' });
  return networks.toString().trim().split(' ')[0];
}

function runK6(): void {
  const readSettings = REALISTIC_POLLING
    ? ['-e', `READS_PER_WINDOW=${LOAD_STUDENTS}`, '-e', `READ_WINDOW=${POLL_INTERVAL_S}s`]
    : ['-e', 'READS_PER_WINDOW=20', '-e', 'READ_WINDOW=1s'];
  execFileSync(
    'docker',
    [
      'run', '--rm', '--network', composeNetworkName(),
      '-v', `${QA_FOLDER}:/scripts:ro`, '-v', `${path.join(QA_FOLDER, 'results')}:/results`,
      '-e', 'BASE_URL=http://api:3000', '-e', `DURATION=${DURATION}`, '-e', `STUDENT_COUNT=${LOAD_STUDENTS}`,
      ...readSettings,
      K6_IMAGE, 'run', '/scripts/qa01-load.js',
    ],
    { stdio: 'inherit' },
  );
}

// k6 leaves out counters that never fired, so a missing metric means 0.
function metricValue(summary: any, metric: string, stat: string): number {
  return summary.metrics[metric]?.values?.[stat] ?? 0;
}

function buildRows(summary: any): ResultRow[] {
  // Rates use the load phase only; the total run time also includes signing in 100 students.
  const seconds = SHORT ? 60 : 600;
  const totalSeconds = summary.state.testRunDurationMs / 1000;
  const p95Read = metricValue(summary, 'read_latency', 'p(95)');
  const p95Write = metricValue(summary, 'write_latency', 'p(95)');
  const reads = metricValue(summary, 'reads', 'count');
  const writes = metricValue(summary, 'writes', 'count');
  const serverErrors = metricValue(summary, 'server_errors', 'count');
  const errorPercent = (100 * serverErrors) / Math.max(1, reads + writes);
  const freshnessS = POLL_INTERVAL_S + p95Read / 1000;
  return [
    check('p95 read latency (GET /api/tickets/me)', '<= 2000 ms', `${p95Read.toFixed(1)} ms`, p95Read <= 2000),
    check('p95 write latency (join, cancel, call-next, start, complete)', '<= 2000 ms', `${p95Write.toFixed(1)} ms`, p95Write <= 2000),
    check('Unexpected server errors (5xx / no answer)', '< 1 %', `${errorPercent.toFixed(3)} % (${serverErrors} of ${reads + writes})`, errorPercent < 1),
    check('Freshness = poll interval 3 s + p95 read (calculated)', '<= 5 s', `${freshnessS.toFixed(2)} s`, freshnessS <= 5),
    info('Achieved read rate', `${(reads / seconds).toFixed(1)} reads/s (${reads} reads)`),
    info('Achieved write rate', `${(writes / seconds).toFixed(1)} writes/s (${writes} writes)`),
    info('Other unexpected statuses (not 5xx)', String(metricValue(summary, 'unexpected_status', 'count'))),
    info('Iterations k6 could not start on time (dropped)', String(metricValue(summary, 'dropped_iterations', 'count'))),
    info('p99 / max read latency', `${metricValue(summary, 'read_latency', 'p(99)').toFixed(1)} / ${metricValue(summary, 'read_latency', 'max').toFixed(1)} ms`),
    info('p99 / max write latency', `${metricValue(summary, 'write_latency', 'p(99)').toFixed(1)} / ${metricValue(summary, 'write_latency', 'max').toFixed(1)} ms`),
    info('Load phase / total run time (incl. sign-in)', `${seconds} s / ${totalSeconds.toFixed(0)} s`),
  ];
}

async function main(): Promise<void> {
  const pool = createQaPool();
  const readLoad = REALISTIC_POLLING ? `${LOAD_STUDENTS} students polling every ${POLL_INTERVAL_S} s (33.3 reads/s)` : '20 reads/s';
  try {
    console.log(`QA-01 performance - ${DURATION}, ${readLoad}, up to 5 writes/s, ${LOAD_STUDENTS} sessions`);
    await startApiInMode(NORMAL_MODE);
    await resetQueueData(pool);
    await addLoadStudents(pool);
    rmSync(SUMMARY_FILE, { force: true });
    runK6();

    const summary = JSON.parse(readFileSync(SUMMARY_FILE, 'utf8'));
    const rows = buildRows(summary);
    const title = `QA-01 Performance and freshness - ${DURATION}, ${readLoad}`;
    printResultTable(title, rows);
    const tag = `qa01${SHORT ? '-short' : ''}${REALISTIC_POLLING ? '-realistic-polling' : ''}`;
    const files = saveResults({
      fileTag: tag,
      title,
      rows,
      method: [
        `k6 ${K6_IMAGE} in a container on the compose network, against the api container. Everything runs on one laptop (Docker Desktop), so k6, API, worker and database share the same CPU.`,
        `${LOAD_STUDENTS} QA-only student accounts are signed in (${LOAD_STUDENTS} concurrent sessions), plus both employees.`,
        `Reads: GET /api/tickets/me at ${readLoad}, random student each time (FR-02 GET /api/queue is not built).`,
        'Writes: 4/s students (each iteration one request: cancel a ticket the worker knows is waiting, otherwise join) + 1/s employees (call-next, start or complete, whichever is next at their counter) = 5 writes/s. Each employee iteration also does one uncounted GET /api/counters/me to decide its step.',
        'Server errors = 5xx or no answer. 404 "no active ticket" and 409 refusals in races are expected answers, counted separately.',
        `Freshness is calculated as the poll interval (${POLL_INTERVAL_S} s, ADR-008) + p95 read latency; SSE is deferred, so there is no per-change push to measure.`,
      ],
    });
    console.log(`Saved: ${files.map((f) => `qa/results/${f}`).join(', ')}`);
  } finally {
    await removeLoadStudents(pool);
    await pool.end();
  }
}

main().catch((error) => {
  console.error('QA-01 run failed:', error);
  process.exit(1);
});
