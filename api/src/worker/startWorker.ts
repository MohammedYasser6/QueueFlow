// Entry point of the worker container: connects the Postgres adapter to the notification worker.
// Layer: worker (start file). One of the two start files allowed to import adapters directly.
import { createDatabasePool, isDatabaseReachable } from '../adapters/postgres/database';
import { startNotificationWorker } from './notificationWorker';

const pool = createDatabasePool();

startNotificationWorker({
  isDatabaseReachable: () => isDatabaseReachable(pool),
  log: (message) => console.log(`[worker] ${new Date().toISOString()} ${message}`),
});
