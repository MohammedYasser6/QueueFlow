// Manager route: change a user's role (FR-11, minimal).
// Layer: http. Role check happens here; AdminService checks the rules again.
import type { FastifyInstance } from 'fastify';
import type { AdminService } from '../../application/adminService';
import type { AuthService } from '../../application/authService';
import { currentUser, requireRole } from '../authMiddleware';

export interface UserRouteDependencies {
  auth: AuthService;
  admin: AdminService;
}

const userIdParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } },
} as const;

// The allowed role values are checked in AdminService, not in this schema: Fastify validates the
// body BEFORE the role check runs, so a strict schema would answer a student's "make me MANAGER"
// with 400 instead of the 403 it deserves.
const roleBody = {
  type: 'object',
  required: ['role'],
  properties: { role: { type: 'string', maxLength: 20 } },
} as const;

export function registerUserRoutes(server: FastifyInstance, deps: UserRouteDependencies): void {
  const managerOnly = requireRole(deps.auth, ['MANAGER']);

  server.put<{ Params: { id: number }; Body: { role: string } }>(
    '/api/users/:id/role',
    { preHandler: managerOnly, schema: { params: userIdParams, body: roleBody } },
    async (request) => {
      const user = await deps.admin.changeUserRole(currentUser(request), request.params.id, request.body.role);
      return { user };
    },
  );
}
