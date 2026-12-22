// Manager routes: office overview, open or close entry (FR-09), pause a counter (FR-09) and
// assign its employee (FR-11). Role changes are in userRoutes.ts.
// Layer: http. Role check happens here; AdminService checks the rules again.
import type { FastifyInstance } from 'fastify';
import type { AdminService } from '../../application/adminService';
import type { AuthService } from '../../application/authService';
import { currentUser, requireRole } from '../authMiddleware';

export interface OfficeRouteDependencies {
  auth: AuthService;
  admin: AdminService;
}

const entryBody = {
  type: 'object',
  required: ['entryOpen'],
  properties: { entryOpen: { type: 'boolean' } },
} as const;

const counterIdParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
} as const;

// Exactly one change per request: {"active": false} or {"employeeId": 6} or {"employeeId": null}.
const counterBody = {
  type: 'object',
  minProperties: 1,
  maxProperties: 1,
  additionalProperties: false,
  properties: {
    active: { type: 'boolean' },
    employeeId: { type: ['integer', 'null'] },
  },
} as const;

export function registerOfficeRoutes(server: FastifyInstance, deps: OfficeRouteDependencies): void {
  const managerOnly = requireRole(deps.auth, ['MANAGER']);

  // Read-only helper for the manager page: everything it shows in one answer.
  server.get('/api/office', { preHandler: managerOnly }, async (request) => {
    return deps.admin.getOfficeOverview(currentUser(request));
  });

  server.put<{ Body: { entryOpen: boolean } }>(
    '/api/office/entry',
    { preHandler: managerOnly, schema: { body: entryBody } },
    async (request) => {
      const entryOpen = await deps.admin.setEntryOpen(currentUser(request), request.body.entryOpen);
      return { entryOpen };
    },
  );

  server.patch<{ Params: { id: number }; Body: { active?: boolean; employeeId?: number | null } }>(
    '/api/counters/:id',
    { preHandler: managerOnly, schema: { params: counterIdParams, body: counterBody } },
    async (request) => {
      const manager = currentUser(request);
      const { active, employeeId } = request.body;
      const counter =
        active !== undefined
          ? await deps.admin.setCounterActive(manager, request.params.id, active)
          : await deps.admin.assignEmployee(manager, request.params.id, employeeId ?? null);
      return { counter };
    },
  );
}
