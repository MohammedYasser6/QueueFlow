// Notification worker: a separate process that sends the "your turn" emails written to the outbox.
// Layer: worker. Its four parts (design section 5.2): poller (startNotificationWorker),
// stale-alert check (isAlertStale), EmailPort (injected), retry scheduler (handleFailedSend).
import type { AlertTicket, EmailPort, OutboxRepository, PendingAlert, SendResult } from '../domain/ports';
import { nextRetryDelayMs, type RetrySettings, shouldGiveUp } from '../domain/retryPolicy';

export interface WorkerDependencies {
  outbox: OutboxRepository;
  email: EmailPort;
  retry: RetrySettings;
  log: (message: string) => void;
  now?: () => Date;
}

const BATCH_SIZE = 20;
export const POLL_INTERVAL_MS = 2_000;

// [QA-04] Why: only alert a student whose ticket is STILL called by the same call. If the ticket
// was started, canceled or marked no-show meanwhile, the alert is stale and must not be sent.
function isAlertStale(alert: PendingAlert, ticket: AlertTicket | null): boolean {
  return !ticket || ticket.status !== 'CALLED' || ticket.callVersion !== alert.callVersion;
}

// [QA-04] Why: retry with a bounded delay (ADR-009); give up only after 15 minutes.
async function handleFailedSend(alert: PendingAlert, result: SendResult, deps: WorkerDependencies) {
  const reason = result.outcome === 'ACCEPTED' ? '' : result.reason;
  const now = deps.now?.() ?? new Date();

  if (result.outcome === 'PERMANENT_FAILURE') {
    await deps.outbox.markFailed(alert.outboxId, `permanent: ${reason}`);
    deps.log(`alert ${alert.outboxId} FAILED permanently: ${reason}`);
    return;
  }
  if (shouldGiveUp(alert.createdAt, now, deps.retry)) {
    await deps.outbox.markFailed(alert.outboxId, `gave up after ${alert.attempts + 1} attempts: ${reason}`);
    deps.log(`alert ${alert.outboxId} FAILED: gave up after ${alert.attempts + 1} attempts (${reason})`);
    return;
  }
  const delayMs = nextRetryDelayMs(alert.attempts + 1, deps.retry);
  await deps.outbox.scheduleRetry(alert.outboxId, delayMs, reason);
  deps.log(`alert ${alert.outboxId} attempt ${alert.attempts + 1} failed (${reason}); retry in ${delayMs} ms`);
}

export async function processAlert(alert: PendingAlert, deps: WorkerDependencies): Promise<void> {
  const ticket = await deps.outbox.findAlertTicket(alert.ticketId);
  if (isAlertStale(alert, ticket)) {
    await deps.outbox.markSuppressed(alert.outboxId, `stale: ticket is ${ticket?.status ?? 'missing'}`);
    deps.log(`alert ${alert.outboxId} SUPPRESSED (ticket is ${ticket?.status ?? 'missing'})`);
    return;
  }

  const result = await deps.email.send({
    to: ticket!.studentEmail,
    ticketNumber: ticket!.ticketNumber,
    counterName: ticket!.counterName ?? 'the counter',
    idempotencyKey: `${alert.ticketId}:${alert.callVersion}`,
  });

  if (result.outcome === 'ACCEPTED') {
    await deps.outbox.markSent(alert.outboxId, result.providerRef);
    deps.log(`alert ${alert.outboxId} SENT to ticket #${ticket!.ticketNumber}`);
    return;
  }
  await handleFailedSend(alert, result, deps);
}

// One pass over the due alerts. Returns how many were processed.
export async function sendPendingAlerts(deps: WorkerDependencies): Promise<number> {
  const dueAlerts = await deps.outbox.findDueAlerts(BATCH_SIZE);
  for (const alert of dueAlerts) {
    try {
      await processAlert(alert, deps);
    } catch (error) {
      // [QA-04] Why: one broken alert (or a database hiccup) must not stop the others.
      deps.log(`alert ${alert.outboxId} could not be processed: ${(error as Error).message}`);
    }
  }
  return dueAlerts.length;
}

// The poller: runs forever, one pass every POLL_INTERVAL_MS. Passes never overlap.
export async function startNotificationWorker(deps: WorkerDependencies): Promise<never> {
  deps.log(`notification worker started (retry delays ${deps.retry.delaysMs.join(', ')} ms)`);
  while (true) {
    try {
      await sendPendingAlerts(deps);
    } catch (error) {
      deps.log(`poll failed (database unreachable?): ${(error as Error).message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}
