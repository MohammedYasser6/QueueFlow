// PostgreSQL implementation of OutboxRepository: reads due alerts and records each attempt's outcome.
// Layer: adapters (PostgreSQL). Used only by the notification worker.
import type pg from 'pg';
import type { AlertTicket, OutboxRepository, PendingAlert } from '../../domain/ports';

export class PostgresOutboxRepository implements OutboxRepository {
  constructor(private readonly pool: pg.Pool) {}

  // One worker process (ADR-003), so a plain SELECT is enough. Several workers would need
  // FOR UPDATE SKIP LOCKED here so two workers never send the same alert.
  async findDueAlerts(limit: number): Promise<PendingAlert[]> {
    const result = await this.pool.query(
      `SELECT id, ticket_id, call_version, attempts, created_at
         FROM notification_outbox
        WHERE status = 'PENDING'
          AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT $1`,
      [limit],
    );
    return result.rows.map((row) => ({
      outboxId: Number(row.id),
      ticketId: row.ticket_id,
      callVersion: row.call_version,
      attempts: row.attempts,
      createdAt: row.created_at,
    }));
  }

  async findAlertTicket(ticketId: string): Promise<AlertTicket | null> {
    const result = await this.pool.query(
      `SELECT t.status, t.call_version, t.ticket_number, c.name AS counter_name, u.email
         FROM tickets t
         JOIN users u ON u.id = t.student_id
         LEFT JOIN counters c ON c.id = t.counter_id
        WHERE t.id = $1`,
      [ticketId],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return {
      status: row.status,
      callVersion: row.call_version,
      ticketNumber: row.ticket_number,
      counterName: row.counter_name,
      studentEmail: row.email,
    };
  }

  async markSent(outboxId: number, providerRef: string | undefined): Promise<void> {
    await this.pool.query(
      `UPDATE notification_outbox
          SET status = 'SENT', attempts = attempts + 1, sent_at = now(), last_error = $2
        WHERE id = $1
          AND status = 'PENDING'`,
      [outboxId, providerRef ? `provider ref ${providerRef}` : null],
    );
  }

  async markSuppressed(outboxId: number, reason: string): Promise<void> {
    await this.pool.query(
      `UPDATE notification_outbox
          SET status = 'SUPPRESSED', last_error = $2
        WHERE id = $1
          AND status = 'PENDING'`,
      [outboxId, reason],
    );
  }

  async scheduleRetry(outboxId: number, delayMs: number, reason: string): Promise<void> {
    // The database clock decides when the alert is due again, the same clock findDueAlerts uses.
    await this.pool.query(
      `UPDATE notification_outbox
          SET attempts = attempts + 1,
              next_attempt_at = now() + make_interval(secs => $2::double precision / 1000),
              last_error = $3
        WHERE id = $1
          AND status = 'PENDING'`,
      [outboxId, delayMs, reason],
    );
  }

  async markFailed(outboxId: number, reason: string): Promise<void> {
    await this.pool.query(
      `UPDATE notification_outbox
          SET status = 'FAILED', attempts = attempts + 1, last_error = $2
        WHERE id = $1
          AND status = 'PENDING'`,
      [outboxId, reason],
    );
  }
}
