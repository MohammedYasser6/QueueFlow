// Helpers for the integration tests: the real services and Postgres repositories wired together
// exactly like startServer.ts does, plus small helpers to reset data and sign in.
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { PostgresCounterRepository } from '../../src/adapters/postgres/counterRepository';
import { isDatabaseReachable } from '../../src/adapters/postgres/database';
import { PostgresOfficeRepository } from '../../src/adapters/postgres/officeRepository';
import { PostgresSessionRepository } from '../../src/adapters/postgres/sessionRepository';
import { PostgresTicketRepository } from '../../src/adapters/postgres/ticketRepository';
import { PostgresUserRepository } from '../../src/adapters/postgres/userRepository';
import { BcryptPasswordChecker } from '../../src/adapters/security/bcryptPasswordChecker';
import { AdminService } from '../../src/application/adminService';
import { AuthService } from '../../src/application/authService';
import { CounterService } from '../../src/application/counterService';
import { QueueService } from '../../src/application/queueService';
import { buildServer } from '../../src/http/server';
import { TEST_DATABASE_URL } from './testDatabase';

export const CSRF = { 'x-requested-with': 'QueueFlow' };

export const USERS = {
  student1: { id: 1, password: 'student123' },
  student2: { id: 2, password: 'student123' },
  student3: { id: 3, password: 'student123' },
  employee1: { id: 6, password: 'employee123' },
  employee2: { id: 7, password: 'employee123' },
  manager: { id: 8, password: 'manager123' },
} as const;

export function createTestPool(): pg.Pool {
  return new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 20 });
}

export function createServices(pool: pg.Pool) {
  const tickets = new PostgresTicketRepository(pool);
  const users = new PostgresUserRepository(pool);
  const office = new PostgresOfficeRepository(pool);
  const counterRepository = new PostgresCounterRepository(pool);
  return {
    tickets,
    admin: new AdminService(users, office, counterRepository, tickets),
    auth: new AuthService(users, new PostgresSessionRepository(pool), new BcryptPasswordChecker()),
    queue: new QueueService(tickets, office),
    counters: new CounterService(tickets, counterRepository),
  };
}

export function buildTestApp(pool: pg.Pool): FastifyInstance {
  const services = createServices(pool);
  return buildServer({
    isDatabaseReachable: () => isDatabaseReachable(pool),
    auth: services.auth,
    queue: services.queue,
    counters: services.counters,
    admin: services.admin,
    cookieSecure: false,
    logger: false,
  });
}

// Empty queue, no sessions, entry open, both counters active - the state every test starts from.
export async function resetQueue(pool: pg.Pool): Promise<void> {
  await pool.query(`TRUNCATE notification_outbox, tickets, sessions`);
  await pool.query(`UPDATE office_settings SET entry_open = TRUE, next_ticket_number = 1`);
  await pool.query(`UPDATE counters SET active = TRUE, employee_id = NULL`);
  await pool.query(`UPDATE counters SET employee_id = CASE id WHEN 1 THEN 6 ELSE 7 END`);
  await pool.query(`UPDATE users SET role = 'STUDENT' WHERE username LIKE 'student%'`);
}

// Signs in through the real login route and returns the session cookie for later requests.
export async function loginAs(app: FastifyInstance, username: keyof typeof USERS): Promise<{ qf_session: string }> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: CSRF,
    payload: { username, password: USERS[username].password },
  });
  const cookie = response.cookies.find((c) => c.name === 'qf_session');
  if (response.statusCode !== 200 || !cookie) {
    throw new Error(`login as ${username} failed: ${response.statusCode} ${response.body}`);
  }
  return { qf_session: cookie.value };
}
