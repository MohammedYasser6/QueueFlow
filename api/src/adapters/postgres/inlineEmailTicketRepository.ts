// QA ONLY - the alternative REJECTED in ADR-003: send the email inside the call-next request.
// Never used unless the api is started with EMAIL_MODE=inline.
// Purpose: `npm run qa:04 -- --unsafe` shows that without the outbox an email outage stops the queue,
// proving the transactional outbox is what keeps queue actions working (QA-04).
// Layer: adapters (PostgreSQL + EmailPort). Ticket locking stays exactly as in the safe version.
import type { EmailPort, Ticket } from '../../domain/ports';
import { PostgresTicketRepository } from './ticketRepository';

export class InlineEmailTicketRepository extends PostgresTicketRepository {
  constructor(
    pool: ConstructorParameters<typeof PostgresTicketRepository>[0],
    private readonly email: EmailPort,
  ) {
    super(pool);
  }

  async callNextWaitingTicket(counterId: number): Promise<Ticket | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const next = await client.query(
        `SELECT id FROM tickets WHERE status = 'WAITING' ORDER BY ticket_number LIMIT 1 FOR UPDATE SKIP LOCKED`,
      );
      if (!next.rows[0]) {
        await client.query('COMMIT');
        return null;
      }
      const ticketId: string = next.rows[0].id;
      const called = await client.query(
        `UPDATE tickets
            SET status = 'CALLED', counter_id = $2, call_version = call_version + 1, called_at = now()
          WHERE id = $1 AND status = 'WAITING'
          RETURNING ticket_number, call_version,
                    (SELECT email FROM users WHERE id = student_id) AS email,
                    (SELECT name FROM counters WHERE id = $2) AS counter_name`,
        [ticketId, counterId],
      );
      const row = called.rows[0];

      // The email provider is now part of the request: if it fails, the whole call-next fails.
      const result = await this.email.send({
        to: row.email,
        ticketNumber: row.ticket_number,
        counterName: row.counter_name,
        idempotencyKey: `${ticketId}:${row.call_version}`,
      });
      if (result.outcome !== 'ACCEPTED') {
        throw new Error(`call-next failed because the email provider failed: ${result.reason}`);
      }
      await client.query('COMMIT');
      return this.findTicketById(ticketId);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
