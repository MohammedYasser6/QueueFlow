// Unit tests for the notification worker with an in-memory outbox and a scripted email sender.
import { beforeEach, describe, expect, it } from 'vitest';
import type { AlertTicket, PendingAlert } from '../../src/domain/ports';
import { DEFAULT_RETRY_SETTINGS } from '../../src/domain/retryPolicy';
import { sendPendingAlerts, type WorkerDependencies } from '../../src/worker/notificationWorker';
import { InMemoryOutboxRepository, ScriptedEmailSender } from './inMemoryPorts';

const CREATED = new Date('2026-12-01T10:00:00Z');

const CALLED_TICKET: AlertTicket = {
  status: 'CALLED',
  callVersion: 1,
  ticketNumber: 7,
  counterName: 'Counter 1',
  studentEmail: 'student1@queueflow.test',
};

function alert(outboxId: number, overrides: Partial<PendingAlert> = {}): PendingAlert {
  return { outboxId, ticketId: `ticket-${outboxId}`, callVersion: 1, attempts: 0, createdAt: CREATED, ...overrides };
}

let outbox: InMemoryOutboxRepository;
let email: ScriptedEmailSender;
let clock: Date;
let deps: WorkerDependencies;

beforeEach(() => {
  outbox = new InMemoryOutboxRepository();
  email = new ScriptedEmailSender();
  clock = new Date('2026-12-01T10:00:01Z');
  deps = { outbox, email, retry: DEFAULT_RETRY_SETTINGS, log: () => {}, now: () => clock };
});

describe('notification worker', () => {
  it('sends a due alert and marks it SENT', async () => {
    outbox.addAlert(alert(1), CALLED_TICKET);
    await sendPendingAlerts(deps);
    expect(email.sent).toEqual(['student1@queueflow.test']);
    expect(outbox.rows[0].status).toBe('SENT');
  });

  it('suppresses a stale alert (ticket no longer CALLED) without sending', async () => {
    outbox.addAlert(alert(1), { ...CALLED_TICKET, status: 'IN_SERVICE' });
    await sendPendingAlerts(deps);
    expect(email.sent).toEqual([]);
    expect(outbox.rows[0].status).toBe('SUPPRESSED');
  });

  it('suppresses an alert from an older call of the same ticket (call_version changed)', async () => {
    outbox.addAlert(alert(1, { callVersion: 1 }), { ...CALLED_TICKET, callVersion: 2 });
    await sendPendingAlerts(deps);
    expect(outbox.rows[0].status).toBe('SUPPRESSED');
  });

  it('schedules a retry after a retryable failure, following 5 s, 15 s, 30 s', async () => {
    email.nextResult = { outcome: 'RETRYABLE_FAILURE', reason: 'provider answered 503' };
    outbox.addAlert(alert(1), CALLED_TICKET);
    const delays: Array<number | null> = [];
    for (let pass = 0; pass < 4; pass++) {
      await sendPendingAlerts(deps);
      delays.push(outbox.rows[0].lastDelayMs);
    }
    expect(delays).toEqual([5_000, 15_000, 30_000, 30_000]);
    expect(outbox.rows[0].status).toBe('PENDING');
    expect(outbox.rows[0].attempts).toBe(4);
  });

  it('marks FAILED on a permanent failure without retrying', async () => {
    email.nextResult = { outcome: 'PERMANENT_FAILURE', reason: 'provider answered 400' };
    outbox.addAlert(alert(1), CALLED_TICKET);
    await sendPendingAlerts(deps);
    expect(outbox.rows[0].status).toBe('FAILED');
  });

  it('gives up (FAILED) when a retryable failure happens 15 minutes after creation', async () => {
    email.nextResult = { outcome: 'RETRYABLE_FAILURE', reason: 'timeout' };
    outbox.addAlert(alert(1, { attempts: 30 }), CALLED_TICKET);
    clock = new Date('2026-12-01T10:15:00Z');
    await sendPendingAlerts(deps);
    expect(outbox.rows[0].status).toBe('FAILED');
  });

  it('keeps going when one alert throws: the next alert is still sent', async () => {
    outbox.addAlert(alert(1), CALLED_TICKET);
    outbox.addAlert(alert(2), CALLED_TICKET);
    let calls = 0;
    const flaky = email.send.bind(email);
    email.send = async (a) => {
      calls++;
      if (calls === 1) throw new Error('adapter bug');
      return flaky(a);
    };
    await sendPendingAlerts(deps);
    expect(outbox.rows[0].status).toBe('PENDING');
    expect(outbox.rows[1].status).toBe('SENT');
  });
});
