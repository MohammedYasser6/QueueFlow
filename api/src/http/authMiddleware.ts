// Authentication, role check and CSRF check that run before every protected route.
// Layer: http. Ownership of tickets is NOT checked here; that lives in the application services.
import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { AuthService } from '../application/authService';
import type { Role, User } from '../domain/ports';
import { sendError } from './errorHandler';

export const SESSION_COOKIE = 'qf_session';
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'QueueFlow';

// Lets route handlers read request.user after requireRole has run.
declare module 'fastify' {
  interface FastifyRequest {
    user?: User;
  }
}

// [QA-03] Why: denials are logged with who/what/why only - never the request body or cookie.
function logDenial(request: FastifyRequest, reason: string, userId?: number): void {
  request.log.warn({ event: 'access_denied', reason, userId, method: request.method, url: request.url });
}

// [QA-03] Why: authenticate and check the role on EVERY protected request (ADR-005).
// 401 = no valid session, 403 = valid session but wrong role.
export function requireRole(auth: AuthService, allowedRoles: Role[]): preHandlerHookHandler {
  return async function checkSessionAndRole(request: FastifyRequest, reply: FastifyReply) {
    const user = await auth.getUserForSession(request.cookies[SESSION_COOKIE]);
    if (!user) {
      logDenial(request, 'no valid session');
      return sendError(reply, 401, 'UNAUTHENTICATED', 'Please sign in');
    }
    if (!allowedRoles.includes(user.role)) {
      logDenial(request, `role ${user.role} not allowed`, user.id);
      return sendError(reply, 403, 'FORBIDDEN', 'You are not allowed to do this');
    }
    request.user = user;
  };
}

// [QA-03] Why: CSRF defence. A cross-site form cannot set custom headers, so every
// state-changing /api request must carry X-Requested-With: QueueFlow (risk R7, ADR-005).
export async function requireCsrfHeader(request: FastifyRequest, reply: FastifyReply) {
  const changesState = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  if (!changesState || !request.url.startsWith('/api/')) {
    return;
  }
  if (request.headers[CSRF_HEADER] !== CSRF_HEADER_VALUE) {
    logDenial(request, 'missing CSRF header');
    return sendError(reply, 403, 'CSRF_HEADER_MISSING', 'Missing X-Requested-With header');
  }
}

// Only call this after requireRole has run on the route.
export function currentUser(request: FastifyRequest): User {
  if (!request.user) {
    throw new Error('currentUser() used on a route without requireRole');
  }
  return request.user;
}
