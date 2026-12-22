// Integration test for the manager's actions (FR-09, FR-11) through HTTP, services and PostgreSQL.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, createTestPool, CSRF, loginAs, resetQueue } from './testApp';

const pool = createTestPool();
const app = buildTestApp(pool);

beforeAll(() => app.ready());
afterAll(async () => {
  await resetQueue(pool);
  await app.close();
  await pool.end();
});
beforeEach(() => resetQueue(pool));

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH';
function send(method: Method, url: string, cookies: Record<string, string>, payload?: object) {
  return app.inject({ method, url, headers: CSRF, cookies, payload });
}

describe('manager actions through the whole stack', () => {
  it('closing entry refuses new students but keeps the waiting ticket', async () => {
    const manager = await loginAs(app, 'manager');
    const waiting = await loginAs(app, 'student1');
    const late = await loginAs(app, 'student2');
    await send('POST', '/api/tickets', waiting);

    const closed = await send('PUT', '/api/office/entry', manager, { entryOpen: false });
    expect(closed.json()).toEqual({ entryOpen: false });
    expect((await send('POST', '/api/tickets', late)).json().error.code).toBe('ENTRY_CLOSED');
    expect((await send('GET', '/api/tickets/me', waiting)).json().ticket.status).toBe('WAITING');

    await send('PUT', '/api/office/entry', manager, { entryOpen: true });
    expect((await send('POST', '/api/tickets', late)).statusCode).toBe(201);
  });

  it('a paused counter cannot call next but can finish its current ticket', async () => {
    const manager = await loginAs(app, 'manager');
    const employee = await loginAs(app, 'employee1');
    await send('POST', '/api/tickets', await loginAs(app, 'student1'));
    const ticketId = (await send('POST', '/api/counters/1/call-next', employee)).json().ticket.id;

    expect((await send('PATCH', '/api/counters/1', manager, { active: false })).json().counter.active).toBe(false);
    expect((await send('POST', `/api/tickets/${ticketId}/start`, employee)).statusCode).toBe(200);
    expect((await send('POST', `/api/tickets/${ticketId}/complete`, employee)).statusCode).toBe(200);
    expect((await send('POST', '/api/counters/1/call-next', employee)).json().error.code).toBe('COUNTER_INACTIVE');
  });

  it('makes a student an employee and gives them a counter that works', async () => {
    const manager = await loginAs(app, 'manager');
    await send('PUT', '/api/users/3/role', manager, { role: 'EMPLOYEE' });
    expect((await send('PATCH', '/api/counters/1', manager, { employeeId: 7 })).statusCode).toBe(409); // works at 2
    expect((await send('PATCH', '/api/counters/1', manager, { employeeId: null })).json().counter.employeeId).toBeNull();
    expect((await send('PATCH', '/api/counters/1', manager, { employeeId: 3 })).json().counter.employeeId).toBe(3);

    const newEmployee = await loginAs(app, 'student3');
    expect((await send('POST', '/api/counters/1/call-next', newEmployee)).statusCode).toBe(204);
    const oldEmployee = await loginAs(app, 'employee1');
    expect((await send('POST', '/api/counters/1/call-next', oldEmployee)).statusCode).toBe(403);
  });

  it('shows the overview without email addresses or password hashes', async () => {
    const response = await send('GET', '/api/office', await loginAs(app, 'manager'));
    expect(response.json()).toMatchObject({ entryOpen: true, waitingCount: 0 });
    expect(response.json().counters).toHaveLength(2);
    expect(response.body).not.toContain('@queueflow.test');
    expect(response.body).not.toContain('$2b$');
  });

  it('[QA-03] refuses every manager route: 401 without a session, 403 for other roles', async () => {
    const student = await loginAs(app, 'student1');
    const employee = await loginAs(app, 'employee1');
    const routes: Array<[Method, string, object | undefined]> = [
      ['GET', '/api/office', undefined],
      ['PUT', '/api/office/entry', { entryOpen: false }],
      ['PATCH', '/api/counters/1', { active: false }],
      ['PATCH', '/api/counters/1', { employeeId: null }],
    ];
    for (const [method, url, body] of routes) {
      expect((await send(method, url, {}, body)).statusCode).toBe(401);
      expect((await send(method, url, student, body)).statusCode).toBe(403);
      expect((await send(method, url, employee, body)).statusCode).toBe(403);
    }
    const office = await pool.query(`SELECT entry_open FROM office_settings`);
    const counter = await pool.query(`SELECT active, employee_id FROM counters WHERE id = 1`);
    expect(office.rows[0].entry_open).toBe(true);
    expect(counter.rows[0]).toEqual({ active: true, employee_id: 6 });
  });
});
