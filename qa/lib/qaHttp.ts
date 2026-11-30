// HTTP helpers for the QA scripts: every measured action goes through the real API, like a browser.
import { performance } from 'node:perf_hooks';

export const API_URL = process.env.QA_API_URL ?? 'http://localhost:3000';

export interface ApiResult {
  status: number; // 0 = no answer (connection refused, reset, timeout)
  body: any;
  ms: number;
}

export interface RequestOptions {
  cookie?: string; // full cookie header, e.g. "qf_session=abc"
  csrfHeader?: boolean; // default true; QA-03 sends requests without it on purpose
  body?: unknown;
}

function request(method: string, path: string, cookie?: string, body?: unknown): Promise<ApiResult> {
  return sendRequest(method, path, { cookie, body });
}

// Any request, including deliberately broken ones (no cookie, forged cookie, no CSRF header).
export async function sendRequest(method: string, path: string, options: RequestOptions = {}): Promise<ApiResult> {
  const { cookie, body } = options;
  const headers: Record<string, string> = {};
  if (options.csrfHeader !== false) headers['X-Requested-With'] = 'QueueFlow';
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const started = performance.now();
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: response.status, body: parsed, ms: performance.now() - started };
  } catch (error) {
    return { status: 0, body: { error: String(error) }, ms: performance.now() - started };
  }
}

// One signed-in user. All requests carry that user's session cookie.
export class ApiSession {
  private constructor(
    readonly username: string,
    private readonly cookie: string,
  ) {}

  static async login(username: string, password: string): Promise<ApiSession> {
    const response = await fetch(`${API_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'QueueFlow', 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const sessionCookie = response.headers.getSetCookie().find((c) => c.startsWith('qf_session='));
    if (response.status !== 200 || !sessionCookie) {
      throw new Error(`login as ${username} failed with ${response.status}`);
    }
    return new ApiSession(username, sessionCookie.split(';')[0]);
  }

  // "qf_session=<id>": the cookie header this session sends.
  get cookieHeader(): string {
    return this.cookie;
  }

  // The session id alone (the value stored in the sessions table).
  get sessionId(): string {
    return this.cookie.split('=')[1];
  }

  logout() {
    return request('POST', '/api/auth/logout', this.cookie);
  }
  counterOverview() {
    return request('GET', '/api/counters/me', this.cookie);
  }
  changeRole(userId: number, role: string) {
    return request('PUT', `/api/users/${userId}/role`, this.cookie, { role });
  }

  join() {
    return request('POST', '/api/tickets', this.cookie);
  }
  myTicket() {
    return request('GET', '/api/tickets/me', this.cookie);
  }
  cancel(ticketId: string) {
    return request('POST', `/api/tickets/${ticketId}/cancel`, this.cookie);
  }
  callNext(counterId: number) {
    return request('POST', `/api/counters/${counterId}/call-next`, this.cookie);
  }
  start(ticketId: string) {
    return request('POST', `/api/tickets/${ticketId}/start`, this.cookie);
  }
  complete(ticketId: string) {
    return request('POST', `/api/tickets/${ticketId}/complete`, this.cookie);
  }
}

export function getHealth(): Promise<ApiResult> {
  return request('GET', '/health');
}

// Polls /health until it answers 200. Returns the milliseconds waited, or null on timeout.
export async function waitUntilHealthy(timeoutMs: number, pollMs = 200): Promise<number | null> {
  const started = performance.now();
  while (performance.now() - started < timeoutMs) {
    const health = await getHealth();
    if (health.status === 200) {
      return performance.now() - started;
    }
    await sleep(pollMs);
  }
  return null;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
