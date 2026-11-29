// Notification worker: separate process that will poll the outbox and send "your turn" emails.
// Layer: worker. Step 1 placeholder: it only proves the process runs and can reach the database.
// The outbox poller, stale-alert check and retry with backoff are added in step 4.

export interface WorkerDependencies {
  isDatabaseReachable: () => Promise<boolean>;
  log: (message: string) => void;
}

const HEARTBEAT_INTERVAL_MS = 10_000;

export function startNotificationWorker(deps: WorkerDependencies): void {
  deps.log('notification worker started');
  setInterval(async () => {
    const databaseOk = await deps.isDatabaseReachable();
    deps.log(`heartbeat: database ${databaseOk ? 'ok' : 'unreachable'}`);
  }, HEARTBEAT_INTERVAL_MS);
}
