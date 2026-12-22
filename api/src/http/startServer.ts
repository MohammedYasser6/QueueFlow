// Entry point of the api container: connects the Postgres adapters to the services and the web server.
// Layer: http (start file). This is one of the two start files allowed to import adapters
// directly; the rest of http/ only uses application and domain code.
import type pg from 'pg';
import { HttpEmailSender } from '../adapters/email/httpEmailSender';
import { PostgresCounterRepository } from '../adapters/postgres/counterRepository';
import { createDatabasePool, isDatabaseReachable } from '../adapters/postgres/database';
import { InlineEmailTicketRepository } from '../adapters/postgres/inlineEmailTicketRepository';
import { NaiveTicketRepository } from '../adapters/postgres/naiveTicketRepository';
import { PostgresOfficeRepository } from '../adapters/postgres/officeRepository';
import { PostgresSessionRepository } from '../adapters/postgres/sessionRepository';
import { PostgresTicketRepository } from '../adapters/postgres/ticketRepository';
import { PostgresUserRepository } from '../adapters/postgres/userRepository';
import { BcryptPasswordChecker } from '../adapters/security/bcryptPasswordChecker';
import { AdminService } from '../application/adminService';
import { AuthService } from '../application/authService';
import { CounterService } from '../application/counterService';
import { QueueService } from '../application/queueService';
import { buildServer, type RunMode } from './server';

// Normal operation uses the safe repository. The two other choices exist only so the QA scripts
// can show what happens WITHOUT a tactic (qa:02 --unsafe, qa:04 --unsafe). Both log a warning.
function createTicketRepository(pool: pg.Pool, mode: RunMode): PostgresTicketRepository {
  if (mode.queueSafety === 'off') {
    console.warn('WARNING: QUEUE_SAFETY=off - naive ticket repository (QA-02 unsafe demo only)');
    return new NaiveTicketRepository(pool);
  }
  if (mode.emailMode === 'inline') {
    console.warn('WARNING: EMAIL_MODE=inline - email sent inside call-next (QA-04 unsafe demo only)');
    return new InlineEmailTicketRepository(pool, new HttpEmailSender(process.env.EMAIL_PROVIDER_URL ?? ''));
  }
  return new PostgresTicketRepository(pool);
}

async function startServer(): Promise<void> {
  const pool = createDatabasePool();
  const mode: RunMode = {
    queueSafety: process.env.QUEUE_SAFETY === 'off' ? 'off' : 'on',
    emailMode: process.env.EMAIL_MODE === 'inline' ? 'inline' : 'outbox',
  };

  const users = new PostgresUserRepository(pool);
  const auth = new AuthService(users, new PostgresSessionRepository(pool), new BcryptPasswordChecker());
  const tickets = createTicketRepository(pool, mode);
  const officeRepository = new PostgresOfficeRepository(pool);
  const counterRepository = new PostgresCounterRepository(pool);
  const queue = new QueueService(tickets, officeRepository);
  const counters = new CounterService(tickets, counterRepository);
  const admin = new AdminService(users, officeRepository, counterRepository, tickets);

  const server = buildServer({
    isDatabaseReachable: () => isDatabaseReachable(pool),
    auth,
    queue,
    counters,
    admin,
    // Demo/LAN setting only. Production must run behind HTTPS with COOKIE_SECURE=true.
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    runMode: mode,
  });

  const port = Number(process.env.PORT ?? 3000);
  await server.listen({ port, host: '0.0.0.0' });
}

startServer().catch((error) => {
  console.error('API failed to start', error);
  process.exit(1);
});
