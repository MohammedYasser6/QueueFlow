// Student ticket routes: join (FR-03), my ticket (FR-04), cancel (FR-05).
// Layer: http. Role check happens here; ticket ownership is checked inside QueueService.
import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../../application/authService';
import type { QueueService } from '../../application/queueService';
import { currentUser, requireRole } from '../authMiddleware';

export interface TicketRouteDependencies {
  auth: AuthService;
  queue: QueueService;
}

export function registerTicketRoutes(server: FastifyInstance, deps: TicketRouteDependencies): void {
  const studentOnly = requireRole(deps.auth, ['STUDENT']);

  // 201 = a new ticket was created, 200 = the student already had one (idempotent join).
  server.post('/api/tickets', { preHandler: studentOnly }, async (request, reply) => {
    const result = await deps.queue.joinQueue(currentUser(request).id);
    return reply.code(result.created ? 201 : 200).send({ ticket: result.ticket });
  });

  server.get('/api/tickets/me', { preHandler: studentOnly }, async (request) => {
    const ticket = await deps.queue.getMyTicket(currentUser(request).id);
    return { ticket };
  });

  server.post<{ Params: { id: string } }>(
    '/api/tickets/:id/cancel',
    { preHandler: studentOnly },
    async (request) => {
      const ticket = await deps.queue.cancelTicket(currentUser(request).id, request.params.id);
      return { ticket };
    },
  );
}
