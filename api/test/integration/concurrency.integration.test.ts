// Integration tests for the QA-02 guarantees under real concurrency against PostgreSQL.
// Small regression version; the full measurement (1,000 of each) is `npm run qa:02`.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createServices, createTestPool, resetQueue, USERS } from './testApp';

const pool = createTestPool();
const { queue, counters } = createServices(pool);

const EMPLOYEE_1 = USERS.employee1.id;
const EMPLOYEE_2 = USERS.employee2.id;

afterAll(() => pool.end());
beforeEach(() => resetQueue(pool));

async function countRows(sql: string): Promise<number> {
  return (await pool.query(sql)).rows[0].n;
}

describe('QA-02 guarantees with real PostgreSQL', () => {
  it('20 parallel duplicate joins create exactly one active ticket', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => queue.joinQueue(USERS.student1.id)));
    expect(new Set(results.map((r) => r.ticket.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await countRows(`SELECT count(*)::int AS n FROM tickets WHERE student_id = 1`)).toBe(1);
  });

  it('two counters calling next at the same moment always get different tickets (20 rounds)', async () => {
    for (let round = 0; round < 20; round++) {
      await resetQueue(pool);
      await queue.joinQueue(USERS.student1.id);
      await queue.joinQueue(USERS.student2.id);

      const [first, second] = await Promise.all([
        counters.callNextTicket(EMPLOYEE_1, 1),
        counters.callNextTicket(EMPLOYEE_2, 2),
      ]);
      expect(first).not.toBeNull();
      expect(second).not.toBeNull();
      expect(first!.id).not.toBe(second!.id);
    }
  });

  it('a cancel racing a call-next ends with exactly one winner (20 rounds)', async () => {
    for (let round = 0; round < 20; round++) {
      await resetQueue(pool);
      const { ticket } = await queue.joinQueue(USERS.student1.id);

      const [cancel, call] = await Promise.allSettled([
        queue.cancelTicket(USERS.student1.id, ticket.id),
        counters.callNextTicket(EMPLOYEE_1, 1),
      ]);
      const finalStatus = (await pool.query(`SELECT status FROM tickets WHERE id = $1`, [ticket.id])).rows[0].status;
      const alerts = await countRows(`SELECT count(*)::int AS n FROM notification_outbox`);

      if (finalStatus === 'CANCELED') {
        expect(cancel.status).toBe('fulfilled');
        expect(call.status === 'fulfilled' && call.value).toBeNull(); // nothing was called
        expect(alerts).toBe(0);
      } else {
        expect(finalStatus).toBe('CALLED');
        expect(cancel.status).toBe('rejected'); // INVALID_TRANSITION
        expect(alerts).toBe(1);
      }
    }
  });

  it('the unique indexes refuse a second active ticket even if code tried to create one', async () => {
    await queue.joinQueue(USERS.student1.id);
    await expect(
      pool.query(`INSERT INTO tickets (ticket_number, student_id, status) VALUES (999, 1, 'WAITING')`),
    ).rejects.toMatchObject({ code: '23505', constraint: 'one_active_ticket_per_student' });

    await queue.joinQueue(USERS.student2.id);
    await counters.callNextTicket(EMPLOYEE_1, 1);
    await expect(
      pool.query(`UPDATE tickets SET status = 'CALLED', counter_id = 1 WHERE student_id = 2`),
    ).rejects.toMatchObject({ code: '23505', constraint: 'one_active_ticket_per_counter' });
  });
});
