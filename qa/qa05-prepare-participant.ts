// QA-05 helper, run by the observer BEFORE each participant (see qa/qa05-usability/README.md).
//   npm run qa:05:prepare -- --participant P03   -> record P02's ticket check, then prepare for P03
//   npm run qa:05:prepare -- --finish            -> record the last participant's ticket check only
// 1. Records what the database shows for the previous participant (student1): tickets created and
//    active tickets, so "no second active ticket" is read from the database, not guessed.
// 2. Resets the queue and puts 2-4 other students in front of the next participant.
// 3. Prints the correct answer for the observer only.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type pg from 'pg';
import { hasFlag, textOption } from './lib/qaArgs';
import { createQaPool, resetQueueData } from './lib/qaDatabase';
import { ApiSession } from './lib/qaHttp';

const KIT_FOLDER = path.resolve(import.meta.dirname, 'qa05-usability');
const CHECKS_FILE = path.join(KIT_FOLDER, 'ticket-checks.csv');
// Who is being tested right now (git-ignored: *.tmp).
const SESSION_FILE = path.resolve(import.meta.dirname, 'results', 'qa05-session.tmp');

interface CurrentParticipant {
  participant: string;
  peopleAhead: number;
  preparedAt: string;
}

async function recordPreviousParticipant(pool: pg.Pool): Promise<void> {
  if (!existsSync(SESSION_FILE)) {
    console.log('No previous participant to record.');
    return;
  }
  const previous: CurrentParticipant = JSON.parse(readFileSync(SESSION_FILE, 'utf8'));
  const counts = (
    await pool.query(
      `SELECT count(*)::int AS created,
              count(*) FILTER (WHERE t.status IN ('WAITING', 'CALLED', 'IN_SERVICE'))::int AS active
         FROM tickets t JOIN users u ON u.id = t.student_id
        WHERE u.username = 'student1'`,
    )
  ).rows[0];
  if (!existsSync(CHECKS_FILE)) {
    writeFileSync(CHECKS_FILE, 'participant,prepared_at,people_ahead,tickets_created,active_tickets\n');
  }
  appendFileSync(CHECKS_FILE, `${previous.participant},${previous.preparedAt},${previous.peopleAhead},${counts.created},${counts.active}\n`);
  console.log(`Recorded ${previous.participant}: tickets created ${counts.created}, active tickets ${counts.active}.`);
}

// Students 2..(1 + peopleAhead) join, so the participant (student1) will be behind them.
async function prepareQueue(pool: pg.Pool, participant: string): Promise<number> {
  await resetQueueData(pool); // also signs out every session, so the phone starts fresh
  const peopleAhead = 2 + Math.floor(Math.random() * 3); // 2, 3 or 4 (students 2-5 exist)
  for (let n = 2; n <= 1 + peopleAhead; n++) {
    const other = await ApiSession.login(`student${n}`, 'student123');
    await other.join();
  }
  const current: CurrentParticipant = { participant, peopleAhead, preparedAt: new Date().toISOString() };
  writeFileSync(SESSION_FILE, JSON.stringify(current));
  return peopleAhead;
}

async function main(): Promise<void> {
  const finish = hasFlag('--finish');
  const participant = textOption('--participant', '');
  if (!finish && !/^P\d{2}$/.test(participant)) {
    throw new Error('Use --participant P01 (P + two digits), or --finish after the last participant.');
  }
  const pool = createQaPool();
  try {
    await recordPreviousParticipant(pool);
    if (finish) {
      rmSync(SESSION_FILE, { force: true }); // nobody is being tested any more
      console.log('Session finished. Now fill in results.csv and run: npm run qa:05');
      return;
    }
    const peopleAhead = await prepareQueue(pool, participant);
    console.log(`\nReady for ${participant}. The participant signs in as student1 / student123.`);
    console.log(`OBSERVER ONLY - correct answer: ${peopleAhead} people ahead (position ${peopleAhead + 1}).\n`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('qa:05:prepare failed:', error.message ?? error);
  process.exit(1);
});
