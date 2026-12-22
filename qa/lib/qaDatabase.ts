// Database and fake-email helpers for the QA scripts. The scripts treat the system as a black box
// (HTTP only) and use SQL only to reset data and to COUNT what really got committed.
import pg from 'pg';

export const QA_DATABASE_URL =
  process.env.QA_DATABASE_URL ?? 'postgres://queueflow:queueflow_demo@127.0.0.1:5433/queueflow';
export const FAKE_EMAIL_URL = process.env.QA_FAKE_EMAIL_URL ?? 'http://localhost:4000';

export function createQaPool(): pg.Pool {
  return new pg.Pool({ connectionString: QA_DATABASE_URL, max: 5 });
}

// Every QA run starts from: no tickets, no alerts, no sessions, entry open, both counters active,
// fake-email working and empty.
export async function resetQueueData(pool: pg.Pool): Promise<void> {
  await pool.query(`TRUNCATE notification_outbox, tickets, sessions`);
  await pool.query(`UPDATE office_settings SET entry_open = TRUE, next_ticket_number = 1`);
  // The manager page can change roles and counter assignments, so put the seeded ones back too.
  await pool.query(`UPDATE users SET role = 'STUDENT' WHERE username LIKE 'student%'`);
  await pool.query(`UPDATE users SET role = 'EMPLOYEE' WHERE username LIKE 'employee%'`);
  await pool.query(`UPDATE counters SET active = TRUE, employee_id = NULL`);
  await pool.query(
    `UPDATE counters
        SET employee_id = (SELECT u.id FROM users u WHERE u.username = 'employee' || counters.id)`,
  );
  await fetch(`${FAKE_EMAIL_URL}/admin/reset`, { method: 'POST' });
}

// Cleanup between rounds (not measured): close every active ticket so the next round starts empty.
export async function closeAllActiveTickets(pool: pg.Pool): Promise<void> {
  await pool.query(
    `UPDATE tickets
        SET status = 'COMPLETED', completed_at = now()
      WHERE status IN ('WAITING', 'CALLED', 'IN_SERVICE')`,
  );
}

export async function setEmailFailMode(on: boolean): Promise<void> {
  const response = await fetch(`${FAKE_EMAIL_URL}/admin/fail-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ on }),
  });
  if (!response.ok) {
    throw new Error(`could not switch fake-email fail mode: ${response.status}`);
  }
}

export async function countEmailsReceived(): Promise<number> {
  const response = await fetch(`${FAKE_EMAIL_URL}/admin/sent`);
  const body = (await response.json()) as { emails: unknown[] };
  return body.emails.length;
}

export async function databaseNow(pool: pg.Pool): Promise<Date> {
  return (await pool.query(`SELECT now() AS now`)).rows[0].now;
}
