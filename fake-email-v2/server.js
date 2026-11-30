// Fake email provider "v2" for the QA-06 modifiability exercise. No real emails are sent.
// Layer: external system stand-in (its own container). Plain Node, no dependencies.
// Its API is deliberately DIFFERENT from fake-email (v1); see qa/qa06-modifiability/PROVIDER-V2-API.md.
//   POST /v2/messages        -> needs "Authorization: Bearer <key>"; 200 {messageId, state}
//   POST /admin/fail-mode    -> {"on": true|false}: answer 503 to every message
//   POST /admin/rate-limit   -> {"on": true|false}: answer 429 with Retry-After
//   GET  /admin/sent         -> accepted messages (used by the QA-06 check)
//   POST /admin/reset        -> clears messages, turns both modes off
//   GET  /health             -> 200
const http = require('node:http');

const PORT = Number(process.env.PORT ?? 4001);
const API_KEY = process.env.EMAIL_V2_API_KEY ?? 'demo-key-v2';
let failMode = false;
let rateLimited = false;
let messages = [];

function readJsonBody(request) {
  return new Promise((resolve) => {
    let raw = '';
    request.on('data', (chunk) => (raw += chunk));
    request.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve(null);
      }
    });
  });
}

function reply(response, status, body, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
}

function errorBody(code, message, retryable) {
  return { error: { code, message, retryable } };
}

async function handleMessage(request, response) {
  if (request.headers.authorization !== `Bearer ${API_KEY}`) {
    return reply(response, 401, errorBody('unauthorized', 'missing or wrong API key', false));
  }
  if (failMode) {
    return reply(response, 503, errorBody('unavailable', 'provider temporarily unavailable', true));
  }
  if (rateLimited) {
    return reply(response, 429, errorBody('rate_limited', 'too many requests', true), { 'Retry-After': '5' });
  }
  const body = await readJsonBody(request);
  if (!body || typeof body.content?.title !== 'string' || typeof body.content?.body !== 'string') {
    return reply(response, 400, errorBody('bad_request', 'content.title and content.body are required', false));
  }
  const address = body.recipient?.address;
  if (typeof address !== 'string' || !address.includes('@')) {
    return reply(response, 422, errorBody('invalid_recipient', 'recipient.address is not a valid address', false));
  }
  // Same dedupeId twice: the provider does not send again and answers with the first message id.
  const earlier = body.dedupeId ? messages.find((m) => m.dedupeId === body.dedupeId) : undefined;
  if (earlier) {
    return reply(response, 200, { messageId: earlier.messageId, state: 'duplicate' });
  }
  const messageId = `v2-${messages.length + 1}`;
  messages.push({ messageId, dedupeId: body.dedupeId ?? null, to: address, title: body.content.title, receivedAt: new Date().toISOString() });
  console.log(`[fake-email-v2] queued ${messageId} to ${address}: ${body.content.title}`);
  return reply(response, 200, { messageId, state: 'queued' });
}

async function setSwitch(request, response, name) {
  const body = await readJsonBody(request);
  const on = Boolean(body?.on);
  if (name === 'fail') failMode = on;
  else rateLimited = on;
  console.log(`[fake-email-v2] ${name} mode is now ${on ? 'ON' : 'OFF'}`);
  return reply(response, 200, { failMode, rateLimited });
}

const server = http.createServer(async (request, response) => {
  const route = `${request.method} ${request.url}`;
  if (route === 'POST /v2/messages') return handleMessage(request, response);
  if (route === 'POST /admin/fail-mode') return setSwitch(request, response, 'fail');
  if (route === 'POST /admin/rate-limit') return setSwitch(request, response, 'rate-limit');
  if (route === 'GET /admin/sent') return reply(response, 200, { failMode, rateLimited, messages });
  if (route === 'POST /admin/reset') {
    failMode = false;
    rateLimited = false;
    messages = [];
    return reply(response, 200, { reset: true });
  }
  if (route === 'GET /health') return reply(response, 200, { status: 'UP', failMode, rateLimited });
  return reply(response, 404, errorBody('not_found', 'no such endpoint', false));
});

server.listen(PORT, () => console.log(`[fake-email-v2] listening on ${PORT}`));
