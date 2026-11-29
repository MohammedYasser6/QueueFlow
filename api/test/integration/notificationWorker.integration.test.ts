// Integration test: call-next writes the outbox row in PostgreSQL, the worker reads it from the real
// outbox table and sends it through the real HttpEmailSender to a simulated provider.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HttpEmailSender } from '../../src/adapters/email/httpEmailSender';
import { PostgresOutboxRepository } from '../../src/adapters/postgres/outboxRepository';
import { sendPendingAlerts, type WorkerDependencies } from '../../src/worker/notificationWorker';
import { FakeEmailSimulator } from '../contract/fakeEmailSimulator';
import { createServices, createTestPool, resetQueue, USERS } from './testApp';

const pool = createTestPool();
const { queue, counters } = createServices(pool);
const provider = new FakeEmailSimulator();

// Very short retry delays so the test does not wait 5 s; the schedule itself is unit-tested.
const RETRY_DELAY_MS = 100;
let worker: WorkerDependencies;

beforeAll(async () => {
  await provider.start();
  worker = {
    outbox: new PostgresOutboxRepository(pool),
    email: new HttpEmailSender(provider.url, 1_000),
    retry: { delaysMs: [RETRY_DELAY_MS], giveUpAfterMs: 60_000 },
    log: () => {},
  };
});
afterAll(async () => {
  await provider.stop();
  await pool.end();
});
beforeEach(async () => {
  await resetQueue(pool);
  provider.reset();
});

async function alertRow() {
  return (await pool.query(`SELECT status, attempts FROM notification_outbox`)).rows[0];
}

async function callStudent1() {
  await queue.joinQueue(USERS.student1.id);
  return counters.callNextTicket(USERS.employee1.id, 1);
}

describe('notification worker with the real outbox', () => {
  it('sends the alert written by call-next and marks it SENT', async () => {
    await callStudent1();
    await sendPendingAlerts(worker);
    expect(await alertRow()).toEqual({ status: 'SENT', attempts: 1 });
    expect(provider.acceptedRecipients()).toEqual(['student1@queueflow.test']);
  });

  it('keeps the alert during a provider outage and sends it after recovery', async () => {
    await callStudent1();
    provider.setMode('unavailable');
    await sendPendingAlerts(worker);
    expect(await alertRow()).toEqual({ status: 'PENDING', attempts: 1 });

    provider.setMode('accept');
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS + 50));
    await sendPendingAlerts(worker);
    expect(await alertRow()).toEqual({ status: 'SENT', attempts: 2 });
  });

  it('suppresses the alert when service started before it could be sent', async () => {
    const called = await callStudent1();
    await counters.startService(USERS.employee1.id, called!.id);
    await sendPendingAlerts(worker);
    expect((await alertRow()).status).toBe('SUPPRESSED');
    expect(provider.acceptedRecipients()).toEqual([]);
  });
});
