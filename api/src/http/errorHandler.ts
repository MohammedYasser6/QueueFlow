// Turns every error into the one response format of design section 6.2:
//   { "error": { "code": "...", "message": "...", "requestId": "..." } }
// Layer: http. Never sends SQL text, stack traces or other users' data.
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

// Error codes raised by the domain and application layers, and the HTTP status for each.
const STATUS_BY_CODE: Record<string, number> = {
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  NOT_YOUR_COUNTER: 403,
  TICKET_NOT_FOUND: 404,
  NO_ACTIVE_TICKET: 404,
  USER_NOT_FOUND: 404,
  COUNTER_NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
  INVALID_ROLE_CHANGE: 409,
  INVALID_ASSIGNMENT: 409,
  ENTRY_CLOSED: 409,
  COUNTER_BUSY: 409,
  COUNTER_INACTIVE: 409,
};

// Denials decided inside the services (ownership / counter checks). The middleware logs the
// 401/403 it decides itself; these are logged here so EVERY denial leaves a trace.
const SERVICE_DENIAL_CODES = ['FORBIDDEN', 'NOT_YOUR_COUNTER', 'TICKET_NOT_FOUND'];

// Errors from the pg driver when PostgreSQL cannot be reached.
const DATABASE_DOWN_CODES = ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', '57P01', '57P03'];

export function sendError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message, requestId: reply.request.id } });
}

export function handleError(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  const code = typeof error.code === 'string' ? error.code : '';

  const knownStatus = STATUS_BY_CODE[code];
  if (knownStatus) {
    if (SERVICE_DENIAL_CODES.includes(code)) {
      // [QA-03] Why: log who was denied what, without request body, cookie or other users' data.
      request.log.warn({ event: 'access_denied', reason: code, userId: request.user?.id, method: request.method, url: request.url });
    }
    return sendError(reply, knownStatus, code, error.message);
  }
  if (error.validation) {
    return sendError(reply, 400, 'VALIDATION_ERROR', error.message);
  }
  // Fastify's own client errors (bad JSON, wrong content type, ...).
  if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
    return sendError(reply, error.statusCode, 'BAD_REQUEST', error.message);
  }
  // Consistency over write availability (design section 6.2): fail fast with 503.
  if (DATABASE_DOWN_CODES.includes(code)) {
    request.log.error({ event: 'storage_unavailable', code });
    return sendError(reply, 503, 'STORAGE_UNAVAILABLE', 'The queue is temporarily unavailable');
  }

  request.log.error(error);
  return sendError(reply, 500, 'INTERNAL_ERROR', 'Something went wrong');
}
