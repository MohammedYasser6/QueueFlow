// QA-01 load script for k6 (runs inside the grafana/k6 container on the compose network).
// Started by qa/qa01-performance.ts - do not run directly unless you set the environment below.
//   reads:  GET /api/tickets/me by the 100 load-test students (20 per second, or 100 per 3 s for
//           --realistic-polling)
//   writes: students join or cancel (4 per second) + employees call-next / start / complete
//           (1 per second) = 5 per second
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://api:3000';
const DURATION = __ENV.DURATION || '10m';
const READS_PER_WINDOW = Number(__ENV.READS_PER_WINDOW || 20);
const READ_WINDOW = __ENV.READ_WINDOW || '1s';
const STUDENT_COUNT = Number(__ENV.STUDENT_COUNT || 100);
const STUDENT_PASSWORD = __ENV.STUDENT_PASSWORD || 'student123';
const EMPLOYEE_PASSWORD = __ENV.EMPLOYEE_PASSWORD || 'employee123';

const readLatency = new Trend('read_latency', true);
const writeLatency = new Trend('write_latency', true);
const reads = new Counter('reads');
const writes = new Counter('writes');
const serverErrors = new Counter('server_errors'); // 5xx or no answer
const unexpectedStatus = new Counter('unexpected_status'); // any other status we did not expect

export const options = {
  setupTimeout: '180s',
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    reads: {
      executor: 'constant-arrival-rate', exec: 'readMyTicket',
      rate: READS_PER_WINDOW, timeUnit: READ_WINDOW, duration: DURATION, preAllocatedVUs: 50, maxVUs: 100,
    },
    studentWrites: {
      executor: 'constant-arrival-rate', exec: 'studentJoinOrCancel',
      rate: 4, timeUnit: '1s', duration: DURATION, preAllocatedVUs: 10, maxVUs: 40,
    },
    employeeWrites: {
      executor: 'constant-arrival-rate', exec: 'employeeServe',
      rate: 1, timeUnit: '1s', duration: DURATION, preAllocatedVUs: 5, maxVUs: 20,
    },
  },
};

const JSON_HEADERS = { 'Content-Type': 'application/json', 'X-Requested-With': 'QueueFlow' };

function login(username, password) {
  const response = http.post(`${BASE_URL}/api/auth/login`, JSON.stringify({ username, password }), { headers: JSON_HEADERS });
  if (response.status !== 200) {
    throw new Error(`login ${username} failed: ${response.status}`);
  }
  return `qf_session=${response.cookies.qf_session[0].value}`;
}

// Runs once: signs in the 100 load-test students and both employees (100 concurrent sessions).
export function setup() {
  const students = [];
  for (let n = 1; n <= STUDENT_COUNT; n++) {
    students.push(login(`loadstudent${String(n).padStart(3, '0')}`, STUDENT_PASSWORD));
  }
  return { students, employees: [login('employee1', EMPLOYEE_PASSWORD), login('employee2', EMPLOYEE_PASSWORD)] };
}

function send(method, path, cookie, kind, expectedStatuses) {
  const response = http.request(method, `${BASE_URL}${path}`, null, {
    headers: { Cookie: cookie, 'X-Requested-With': 'QueueFlow' },
    tags: { kind },
  });
  if (kind === 'read') { readLatency.add(response.timings.duration); reads.add(1); }
  if (kind === 'write') { writeLatency.add(response.timings.duration); writes.add(1); }
  if (response.status === 0 || response.status >= 500) serverErrors.add(1, { kind });
  else if (!expectedStatuses.includes(response.status)) unexpectedStatus.add(1, { kind, status: String(response.status) });
  return response;
}

function randomItem(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// Read: a student's browser polling its ticket. 404 = "no active ticket" is a normal answer.
export function readMyTicket(data) {
  send('GET', '/api/tickets/me', randomItem(data.students), 'read', [200, 404]);
}

// Tickets this k6 worker (VU) saw WAITING, by student index. Each VU has its own copy, so the
// knowledge can be out of date; the API's answers (200 existing ticket, 409 already called) cover that.
const knownWaitingTicket = {};

// Write: exactly ONE request per iteration - cancel a ticket we know is waiting, otherwise join.
export function studentJoinOrCancel(data) {
  const index = Math.floor(Math.random() * data.students.length);
  const cookie = data.students[index];
  const ticketId = knownWaitingTicket[index];
  if (ticketId) {
    delete knownWaitingTicket[index];
    send('POST', `/api/tickets/${ticketId}/cancel`, cookie, 'write', [200, 409]);
    return;
  }
  const joined = send('POST', '/api/tickets', cookie, 'write', [200, 201]);
  if ((joined.status === 200 || joined.status === 201) && joined.json('ticket.status') === 'WAITING') {
    knownWaitingTicket[index] = joined.json('ticket.id');
  }
}

// Write: one employee takes the next step at their counter: call next -> start -> complete.
// 409 can happen when two iterations act on the same counter at once; that is a correct refusal.
export function employeeServe(data) {
  const counter = Math.random() < 0.5 ? 1 : 2;
  const cookie = data.employees[counter - 1];
  const overview = send('GET', '/api/counters/me', cookie, 'helper', [200]);
  const current = overview.status === 200 ? overview.json('currentTicket') : null;
  if (!current) {
    send('POST', `/api/counters/${counter}/call-next`, cookie, 'write', [200, 204, 409]);
  } else if (current.status === 'CALLED') {
    send('POST', `/api/tickets/${current.id}/start`, cookie, 'write', [200, 409]);
  } else {
    send('POST', `/api/tickets/${current.id}/complete`, cookie, 'write', [200, 409]);
  }
}

// The wrapper script reads this JSON file (the .tmp name keeps it out of git).
export function handleSummary(data) {
  return { '/results/qa01-k6-summary.tmp': JSON.stringify(data) };
}
