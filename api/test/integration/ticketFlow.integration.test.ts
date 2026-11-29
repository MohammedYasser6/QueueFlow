// Integration test across all component boundaries: HTTP route -> auth middleware -> application
// service -> domain rules -> Postgres repository -> real PostgreSQL (no mocks).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, createTestPool, CSRF, loginAs, resetQueue } from './testApp';

const pool = createTestPool();
const app = buildTestApp(pool);

beforeAll(() => app.ready());
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(() => resetQueue(pool));

async function post(url: string, cookies: Record<string, string>) {
  return app.inject({ method: 'POST', url, headers: CSRF, cookies });
}

describe('ticket life cycle through the whole stack', () => {
  it('join (idempotent) -> call-next (with outbox row) -> start -> complete', async () => {
    const student = await loginAs(app, 'student1');
    const employee = await loginAs(app, 'employee1');

    const firstJoin = await post('/api/tickets', student);
    const secondJoin = await post('/api/tickets', student);
    expect(firstJoin.statusCode).toBe(201);
    expect(secondJoin.statusCode).toBe(200);
    const ticketId = firstJoin.json().ticket.id;
    expect(secondJoin.json().ticket.id).toBe(ticketId);

    const called = await post('/api/counters/1/call-next', employee);
    expect(called.statusCode).toBe(200);
    expect(called.json().ticket).toMatchObject({ id: ticketId, status: 'CALLED', counterName: 'Counter 1' });

    // The alert was written in the same transaction as CALLED, with the matching call_version.
    const outbox = await pool.query(
      `SELECT o.status, o.call_version, t.call_version AS ticket_call_version
         FROM notification_outbox o JOIN tickets t ON t.id = o.ticket_id
        WHERE o.ticket_id = $1`,
      [ticketId],
    );
    expect(outbox.rows).toEqual([{ status: 'PENDING', call_version: 1, ticket_call_version: 1 }]);

    const mine = await app.inject({ method: 'GET', url: '/api/tickets/me', cookies: student });
    expect(mine.json().ticket).toMatchObject({ status: 'CALLED', counterName: 'Counter 1' });

    expect((await post(`/api/tickets/${ticketId}/start`, employee)).json().ticket.status).toBe('IN_SERVICE');
    expect((await post(`/api/tickets/${ticketId}/complete`, employee)).json().ticket.status).toBe('COMPLETED');

    const afterwards = await app.inject({ method: 'GET', url: '/api/tickets/me', cookies: student });
    expect(afterwards.statusCode).toBe(404);
    expect(afterwards.json().error.code).toBe('NO_ACTIVE_TICKET');
  });

  it('rejects a new join with 409 ENTRY_CLOSED when entry is closed', async () => {
    await pool.query(`UPDATE office_settings SET entry_open = FALSE`);
    const student = await loginAs(app, 'student1');
    const response = await post('/api/tickets', student);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('ENTRY_CLOSED');
    expect((await pool.query(`SELECT count(*)::int AS n FROM tickets`)).rows[0].n).toBe(0);
  });

  it("answers 404 when a student cancels another student's ticket, and the ticket is unchanged", async () => {
    const owner = await loginAs(app, 'student1');
    const other = await loginAs(app, 'student2');
    const ticketId = (await post('/api/tickets', owner)).json().ticket.id;

    const response = await post(`/api/tickets/${ticketId}/cancel`, other);
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain(ticketId);
    const row = await pool.query(`SELECT status FROM tickets WHERE id = $1`, [ticketId]);
    expect(row.rows[0].status).toBe('WAITING');
  });

  it('answers 401 without a session and 403 for the wrong role', async () => {
    const student = await loginAs(app, 'student1');
    expect((await app.inject({ method: 'GET', url: '/api/tickets/me' })).statusCode).toBe(401);
    expect((await post('/api/counters/1/call-next', student)).statusCode).toBe(403);
  });
});
