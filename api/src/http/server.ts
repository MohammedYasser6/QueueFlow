// Builds the Fastify web server: plugins, error handler, routes and the static pages.
// Layer: http. Receives its dependencies from startServer.ts, so routes never create
// database connections themselves.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AuthService } from '../application/authService';
import type { CounterService } from '../application/counterService';
import type { QueueService } from '../application/queueService';
import { requireCsrfHeader } from './authMiddleware';
import { handleError } from './errorHandler';
import { registerAuthRoutes } from './routes/authRoutes';
import { registerCounterRoutes } from './routes/counterRoutes';
import { registerTicketRoutes } from './routes/ticketRoutes';

export interface ServerDependencies {
  isDatabaseReachable: () => Promise<boolean>;
  auth: AuthService;
  queue: QueueService;
  counters: CounterService;
  cookieSecure: boolean;
  logger?: boolean;
}

const PUBLIC_FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public');

export function buildServer(deps: ServerDependencies): FastifyInstance {
  const server = Fastify({ logger: deps.logger ?? true });

  server.register(fastifyCookie);
  server.register(fastifyStatic, { root: PUBLIC_FOLDER });
  server.setErrorHandler(handleError);
  server.addHook('preHandler', requireCsrfHeader);

  // [QA-04] Why: Docker uses this health check to see when the API is usable again after a restart.
  server.get('/health', async (_request, reply) => {
    const databaseOk = await deps.isDatabaseReachable();
    if (!databaseOk) {
      return reply.code(503).send({ status: 'DOWN', database: 'unreachable' });
    }
    return { status: 'UP', database: 'ok' };
  });

  server.get('/', async (_request, reply) => reply.redirect('/login.html'));

  registerAuthRoutes(server, { auth: deps.auth, cookieSecure: deps.cookieSecure });
  registerTicketRoutes(server, { auth: deps.auth, queue: deps.queue });
  registerCounterRoutes(server, { auth: deps.auth, counters: deps.counters });

  return server;
}
