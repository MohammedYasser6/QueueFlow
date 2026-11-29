// Employee routes: call next (FR-06), start and complete service (FR-07), counter overview.
// Layer: http. Role check happens here; counter ownership is checked inside CounterService.
import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../../application/authService';
import type { CounterService } from '../../application/counterService';
import { currentUser, requireRole } from '../authMiddleware';

export interface CounterRouteDependencies {
  auth: AuthService;
  counters: CounterService;
}

const counterIdParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
} as const;

export function registerCounterRoutes(server: FastifyInstance, deps: CounterRouteDependencies): void {
  const employeeOnly = requireRole(deps.auth, ['EMPLOYEE']);
  const staff = requireRole(deps.auth, ['EMPLOYEE', 'MANAGER']);

  // 200 + ticket, or 204 when nobody is waiting.
  server.post<{ Params: { id: number } }>(
    '/api/counters/:id/call-next',
    { preHandler: employeeOnly, schema: { params: counterIdParams } },
    async (request, reply) => {
      const ticket = await deps.counters.callNextTicket(currentUser(request).id, request.params.id);
      if (!ticket) {
        return reply.code(204).send();
      }
      return { ticket };
    },
  );

  server.post<{ Params: { id: string } }>(
    '/api/tickets/:id/start',
    { preHandler: employeeOnly },
    async (request) => {
      const ticket = await deps.counters.startService(currentUser(request).id, request.params.id);
      return { ticket };
    },
  );

  server.post<{ Params: { id: string } }>(
    '/api/tickets/:id/complete',
    { preHandler: employeeOnly },
    async (request) => {
      const ticket = await deps.counters.completeService(currentUser(request).id, request.params.id);
      return { ticket };
    },
  );

  // Read-only helper for the employee page: my counter, its current ticket, how many are waiting.
  server.get('/api/counters/me', { preHandler: staff }, async (request) => {
    return deps.counters.getMyCounterOverview(currentUser(request).id);
  });
}
