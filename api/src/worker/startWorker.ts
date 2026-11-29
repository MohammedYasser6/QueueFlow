// Entry point of the worker container: connects the Postgres outbox and the email adapter to the worker.
// Layer: worker (start file). One of the two start files allowed to import adapters directly.
import { HttpEmailSender } from '../adapters/email/httpEmailSender';
import { createDatabasePool } from '../adapters/postgres/database';
import { PostgresOutboxRepository } from '../adapters/postgres/outboxRepository';
import { DEFAULT_RETRY_SETTINGS, type RetrySettings } from '../domain/retryPolicy';
import { startNotificationWorker } from './notificationWorker';

// The QA-04 script can shorten the schedule, e.g. RETRY_DELAYS_MS=1000,2000,5000.
function readRetrySettings(): RetrySettings {
  const delays = process.env.RETRY_DELAYS_MS;
  const giveUp = process.env.RETRY_GIVE_UP_AFTER_MS;
  return {
    delaysMs: delays ? delays.split(',').map((value) => Number(value.trim())) : DEFAULT_RETRY_SETTINGS.delaysMs,
    giveUpAfterMs: giveUp ? Number(giveUp) : DEFAULT_RETRY_SETTINGS.giveUpAfterMs,
  };
}

const providerUrl = process.env.EMAIL_PROVIDER_URL;
if (!providerUrl) {
  throw new Error('EMAIL_PROVIDER_URL is not set');
}

startNotificationWorker({
  outbox: new PostgresOutboxRepository(createDatabasePool()),
  email: new HttpEmailSender(providerUrl),
  retry: readRetrySettings(),
  log: (message) => console.log(`[worker] ${new Date().toISOString()} ${message}`),
});
