// Fake email provider for the demo and QA-04 fault injection. No real emails are sent.
// Layer: external system stand-in (its own container). Plain Node, no dependencies.
//   POST /send               -> logs the email, returns 202 (or 503 while FAIL mode is on)
//   POST /admin/fail-mode    -> body {"on": true|false} switches FAIL mode
//   GET  /admin/sent         -> list of accepted emails (used by the QA scripts)
//   POST /admin/reset        -> clears the list and turns FAIL mode off
//   GET  /health             -> 200
const http = require('node:http');

const PORT = Number(process.env.PORT ?? 4000);
let failMode = false;
let sentEmails = [];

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

function reply(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function handleSend(request, response) {
  const email = await readJsonBody(request);
  if (failMode) {
    console.log(`[fake-email] FAIL mode: rejected email to ${email?.to}`);
    return reply(response, 503, { error: 'provider unavailable (fail mode)' });
  }
  if (!email || !email.to) {
    return reply(response, 400, { error: 'missing "to"' });
  }
  const accepted = { ...email, receivedAt: new Date().toISOString() };
  sentEmails.push(accepted);
  console.log(`[fake-email] sent to ${email.to}: ${email.subject ?? ''}`);
  return reply(response, 202, { id: `fake-${sentEmails.length}` });
}

async function handleFailMode(request, response) {
  const body = await readJsonBody(request);
  failMode = Boolean(body?.on);
  console.log(`[fake-email] FAIL mode is now ${failMode ? 'ON' : 'OFF'}`);
  return reply(response, 200, { failMode });
}

const server = http.createServer(async (request, response) => {
  const route = `${request.method} ${request.url}`;
  if (route === 'POST /send') return handleSend(request, response);
  if (route === 'POST /admin/fail-mode') return handleFailMode(request, response);
  if (route === 'GET /admin/sent') return reply(response, 200, { failMode, emails: sentEmails });
  if (route === 'POST /admin/reset') {
    failMode = false;
    sentEmails = [];
    return reply(response, 200, { reset: true });
  }
  if (route === 'GET /health') return reply(response, 200, { status: 'UP', failMode });
  return reply(response, 404, { error: 'not found' });
});

server.listen(PORT, () => console.log(`[fake-email] listening on ${PORT}`));
