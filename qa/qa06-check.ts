// QA-06 Modifiability: checks the result of the provider-swap exercise (qa/qa06-modifiability/INSTRUCTIONS.md).
// Run:  npm run qa:06:check -- --since <start commit> [--log qa/qa06-modifiability/timing-log.md]
// It does NOT write the adapter; the team does that while being timed.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type pg from 'pg';
import { textOption } from './lib/qaArgs';
import { createQaPool, resetQueueData } from './lib/qaDatabase';
import { ApiSession, sleep } from './lib/qaHttp';
import { check, info, printResultTable, saveResults, type ResultRow } from './lib/qaReport';

const ROOT = path.resolve(import.meta.dirname, '..');
const SINCE = textOption('--since', '');
const LOG_FILE = path.resolve(textOption('--log', path.join(ROOT, 'qa', 'qa06-modifiability', 'timing-log.md')));
const ADAPTER_FILE = 'api/src/adapters/email/emailV2Sender.ts';
const V2_ADMIN_URL = 'http://localhost:4001';
const TARGET_MINUTES = 4 * 60;

// Queue-ordering and ticket-state code: the scenario says none of it may change.
const FORBIDDEN = [
  /^api\/src\/domain\//,
  /^api\/src\/application\/queueService\.ts$/,
  /^api\/src\/application\/counterService\.ts$/,
  /^api\/src\/adapters\/postgres\/ticketRepository\.ts$/,
  /^db\//,
];

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, stdio: 'pipe' }).toString().trim();
}

// Committed and uncommitted changes since the start commit, plus new untracked files.
function changedFiles(): string[] {
  const tracked = git('diff', '--name-only', SINCE).split('\n');
  const untracked = git('ls-files', '--others', '--exclude-standard').split('\n');
  return [...new Set([...tracked, ...untracked])].filter(Boolean);
}

function runNpm(script: string): boolean {
  console.log(`\n> npm run ${script}`);
  const result = spawnSync('npm', ['run', script], { cwd: ROOT, stdio: 'inherit', shell: true });
  return result.status === 0;
}

function findV2ContractTest(): string | null {
  const folder = path.join(ROOT, 'api', 'test', 'contract');
  const candidate = readdirSync(folder).find(
    (file) => /v2/i.test(file) && file.endsWith('.test.ts') && readFileSync(path.join(folder, file), 'utf8').includes('describeEmailPortContract'),
  );
  return candidate ?? null;
}

function restartWorker(provider: 'v1' | 'v2'): void {
  execFileSync('docker', ['compose', 'up', '-d', '--build', '--force-recreate', '--no-deps', 'worker'], {
    cwd: ROOT,
    env: { ...process.env, EMAIL_PROVIDER: provider },
    stdio: 'pipe',
  });
}

// One real call-next with the worker on v2: the email must arrive at fake-email-v2.
async function endToEndWithV2(pool: pg.Pool): Promise<string> {
  restartWorker('v2');
  try {
    await resetQueueData(pool);
    await fetch(`${V2_ADMIN_URL}/admin/reset`, { method: 'POST' });
    const student = await ApiSession.login('student1', 'student123');
    const employee = await ApiSession.login('employee1', 'employee123');
    await student.join();
    await employee.callNext(1);
    for (let waited = 0; waited < 30_000; waited += 500) {
      const sent = (await (await fetch(`${V2_ADMIN_URL}/admin/sent`)).json()) as { messages: unknown[] };
      if (sent.messages.length > 0) return `email received by fake-email-v2 after ${(waited / 1000).toFixed(1)} s`;
      await sleep(500);
    }
    return 'FAILED: no email at fake-email-v2 within 30 s';
  } finally {
    await resetQueueData(pool);
    restartWorker('v1');
  }
}

function workingMinutesFromLog(): number | null {
  if (!existsSync(LOG_FILE)) return null;
  const match = readFileSync(LOG_FILE, 'utf8').match(/Total working time \(minutes\):\s*(\d+)/);
  return match ? Number(match[1]) : null;
}

async function main(): Promise<void> {
  if (!SINCE) throw new Error('Use --since <start commit> (written in timing-log.md).');
  const pool = createQaPool();
  try {
    const changed = changedFiles();
    const forbiddenChanged = changed.filter((file) => FORBIDDEN.some((pattern) => pattern.test(file)));
    const adapterExists = existsSync(path.join(ROOT, ADAPTER_FILE));
    const contractTest = findV2ContractTest();
    const testsPass = runNpm('test');
    const architecturePass = runNpm('check:arch');
    const endToEnd = adapterExists ? await endToEndWithV2(pool) : 'not run: adapter does not exist yet';
    const minutes = workingMinutesFromLog();

    const rows: ResultRow[] = [
      check('Queue-ordering / ticket-state files changed', '0', forbiddenChanged.length ? forbiddenChanged.join(', ') : '0', forbiddenChanged.length === 0),
      check(`New adapter ${ADAPTER_FILE}`, 'exists', adapterExists ? 'exists' : 'missing', adapterExists),
      check('EmailPort contract test for v2', 'exists and uses the shared contract', contractTest ?? 'missing', contractTest !== null),
      check('npm test (unit + all contract tests)', 'pass', testsPass ? 'pass' : 'FAIL', testsPass),
      check('npm run check:arch (layer rules)', 'pass', architecturePass ? 'pass' : 'FAIL', architecturePass),
      check('End to end: call-next with EMAIL_PROVIDER=v2', 'email arrives at v2', endToEnd, endToEnd.startsWith('email received')),
      check('Working time (from timing-log.md)', `<= ${TARGET_MINUTES} min (4 h)`, minutes === null ? 'not recorded' : `${minutes} min`, minutes !== null && minutes <= TARGET_MINUTES),
      info(`Files changed since ${SINCE.slice(0, 8)}`, String(changed.length)),
    ];
    const title = 'QA-06 Modifiability - email provider swap';
    printResultTable(title, rows);
    const files = saveResults({
      fileTag: 'qa06',
      title,
      rows,
      method: [
        'A team member implemented the v2 provider behind EmailPort while a second member timed the work (qa/qa06-modifiability/INSTRUCTIONS.md).',
        `Changed files are taken from git since the start commit ${SINCE} (committed, uncommitted and new files).`,
        'Forbidden: api/src/domain/**, queueService.ts, counterService.ts, ticketRepository.ts, db/**.',
        'End to end: worker rebuilt and restarted with EMAIL_PROVIDER=v2; one student joins, one call-next; the email must reach fake-email-v2; the worker is then put back on v1.',
      ],
      raw: [{ name: 'changed-files', header: ['file', 'forbidden'], rows: changed.map((f) => [f, forbiddenChanged.includes(f) ? 'yes' : 'no']) }],
    });
    console.log(`Saved: ${files.map((f) => `qa/results/${f}`).join(', ')}`);
    console.log('\nLast step required by the scenario: run `npm run qa:02` - it must still PASS.');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('QA-06 check failed:', error.message ?? error);
  process.exit(1);
});
