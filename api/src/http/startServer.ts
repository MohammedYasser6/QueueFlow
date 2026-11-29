// Entry point of the api container: connects the Postgres adapters to the services and the web server.
// Layer: http (start file). This is one of the two start files allowed to import adapters
// directly; the rest of http/ only uses application and domain code.
import { PostgresCounterRepository } from '../adapters/postgres/counterRepository';
import { createDatabasePool, isDatabaseReachable } from '../adapters/postgres/database';
import { PostgresOfficeRepository } from '../adapters/postgres/officeRepository';
import { PostgresSessionRepository } from '../adapters/postgres/sessionRepository';
import { PostgresTicketRepository } from '../adapters/postgres/ticketRepository';
import { PostgresUserRepository } from '../adapters/postgres/userRepository';
import { BcryptPasswordChecker } from '../adapters/security/bcryptPasswordChecker';
import { AuthService } from '../application/authService';
import { CounterService } from '../application/counterService';
import { QueueService } from '../application/queueService';
import { buildServer } from './server';

async function startServer(): Promise<void> {
  const pool = createDatabasePool();

  const auth = new AuthService(
    new PostgresUserRepository(pool),
    new PostgresSessionRepository(pool),
    new BcryptPasswordChecker(),
  );
  const tickets = new PostgresTicketRepository(pool);
  const queue = new QueueService(tickets, new PostgresOfficeRepository(pool));
  const counters = new CounterService(tickets, new PostgresCounterRepository(pool));

  const server = buildServer({
    isDatabaseReachable: () => isDatabaseReachable(pool),
    auth,
    queue,
    counters,
    // Demo/LAN setting only. Production must run behind HTTPS with COOKIE_SECURE=true.
    cookieSecure: process.env.COOKIE_SECURE === 'true',
  });

  const port = Number(process.env.PORT ?? 3000);
  await server.listen({ port, host: '0.0.0.0' });
}

startServer().catch((error) => {
  console.error('API failed to start', error);
  process.exit(1);
});
