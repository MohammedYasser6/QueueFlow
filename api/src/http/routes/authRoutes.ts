// Routes for signing in and out (FR-01).
// Layer: http. Only translates HTTP <-> AuthService; the rules live in the service.
import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../../application/authService';
import { currentUser, requireRole, SESSION_COOKIE } from '../authMiddleware';

export interface AuthRouteDependencies {
  auth: AuthService;
  cookieSecure: boolean;
}

const loginBodySchema = {
  type: 'object',
  required: ['username', 'password'],
  properties: {
    username: { type: 'string', minLength: 1, maxLength: 100 },
    password: { type: 'string', minLength: 1, maxLength: 200 },
  },
} as const;

export function registerAuthRoutes(server: FastifyInstance, deps: AuthRouteDependencies): void {
  const anyRole = requireRole(deps.auth, ['STUDENT', 'EMPLOYEE', 'MANAGER']);

  server.post<{ Body: { username: string; password: string } }>(
    '/api/auth/login',
    { schema: { body: loginBodySchema } },
    async (request, reply) => {
      const result = await deps.auth.login(request.body.username, request.body.password);
      // [QA-03] Why: HttpOnly so page scripts cannot read the session id; SameSite=Lax so other
      // sites cannot send it with their forms. Secure is configurable for the local/LAN demo.
      reply.setCookie(SESSION_COOKIE, result.sessionId, {
        httpOnly: true,
        sameSite: 'lax',
        secure: deps.cookieSecure,
        path: '/',
        expires: result.expiresAt,
      });
      return { user: result.user };
    },
  );

  server.post('/api/auth/logout', { preHandler: anyRole }, async (request, reply) => {
    await deps.auth.logout(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  // Used by the pages to learn who is signed in and which page to show.
  server.get('/api/auth/me', { preHandler: anyRole }, async (request) => {
    return { user: currentUser(request) };
  });
}
