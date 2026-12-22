// Builds the Fastify web server: plugins, error handler, routes and the static pages.
// Layer: http. Receives its dependencies from startServer.ts, so routes never create
// database connections themselves.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AdminService } from '../application/adminService';
import type { AuthService } from '../application/authService';
import type { CounterService } from '../application/counterService';
import type { QueueService } from '../application/queueService';
import { requireCsrfHeader } from './authMiddleware';
import { handleError } from './errorHandler';
import { registerAuthRoutes } from './routes/authRoutes';
import { registerCounterRoutes } from './routes/counterRoutes';
import { registerOfficeRoutes } from './routes/officeRoutes';
import { registerTicketRoutes } from './routes/ticketRoutes';
import { registerUserRoutes } from './routes/userRoutes';

// Which tactics are switched on. Always on/outbox in normal use; the QA scripts read it from
// /health to be sure they are testing the mode they think they are testing.
export interface RunMode {
  queueSafety: 'on' | 'off';
  emailMode: 'outbox' | 'inline';
}

export interface ServerDependencies {
  isDatabaseReachable: () => Promise<boolean>;
  auth: AuthService;
  queue: QueueService;
  counters: CounterService;
  admin: AdminService;
  cookieSecure: boolean;
  logger?: boolean;
  runMode?: RunMode;
}

const NORMAL_MODE: RunMode = { queueSafety: 'on', emailMode: 'outbox' };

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
    const mode = deps.runMode ?? NORMAL_MODE;
    if (!databaseOk) {
      return reply.code(503).send({ status: 'DOWN', database: 'unreachable', mode });
    }
    return { status: 'UP', database: 'ok', mode };
  });

  server.get('/', async (_request, reply) => reply.redirect('/login.html'));

  registerAuthRoutes(server, { auth: deps.auth, cookieSecure: deps.cookieSecure });
  registerTicketRoutes(server, { auth: deps.auth, queue: deps.queue });
  registerCounterRoutes(server, { auth: deps.auth, counters: deps.counters });
  registerUserRoutes(server, { auth: deps.auth, admin: deps.admin });
  registerOfficeRoutes(server, { auth: deps.auth, admin: deps.admin });

  return server;
}
