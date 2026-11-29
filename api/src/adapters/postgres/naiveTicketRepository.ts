// QA ONLY - DELIBERATELY UNSAFE. Never used unless the api is started with QUEUE_SAFETY=off.
// Purpose: `npm run qa:02 -- --unsafe` shows what happens WITHOUT the QA-02 tactics, so we can prove
// that the tactics (row lock, compare-and-set, duplicate-join handling) are what make QA-02 pass.
// Layer: adapters (PostgreSQL). Same interface as PostgresTicketRepository; only these three
// methods are replaced by the "obvious" naive versions a developer might write first.
import type { Ticket } from '../../domain/ports';
import { PostgresTicketRepository } from './ticketRepository';

export class NaiveTicketRepository extends PostgresTicketRepository {
  // Naive join: no handling of a racing duplicate. If the database index refuses the second
  // ticket the request fails (500); if the index is dropped, a duplicate ticket is created.
  async insertWaitingTicket(studentId: number): Promise<Ticket | null> {
    const numbered = await this.pool.query(
      `UPDATE office_settings
          SET next_ticket_number = next_ticket_number + 1
        WHERE id = 1
        RETURNING next_ticket_number - 1 AS ticket_number`,
    );
    const inserted = await this.pool.query(
      `INSERT INTO tickets (ticket_number, student_id, status)
       VALUES ($1, $2, 'WAITING')
       RETURNING id`,
      [numbered.rows[0].ticket_number, studentId],
    );
    return this.findTicketById(inserted.rows[0].id);
  }

  // Naive call-next: plain SELECT then UPDATE. No FOR UPDATE SKIP LOCKED, no transaction and no
  // "AND status = 'WAITING'", so two counters can read and take the same ticket.
  async callNextWaitingTicket(counterId: number): Promise<Ticket | null> {
    const next = await this.pool.query(
      `SELECT id
         FROM tickets
        WHERE status = 'WAITING'
        ORDER BY ticket_number
        LIMIT 1`,
    );
    if (!next.rows[0]) {
      return null;
    }
    const ticketId = next.rows[0].id;
    const called = await this.pool.query(
      `UPDATE tickets
          SET status = 'CALLED', counter_id = $2, call_version = call_version + 1, called_at = now()
        WHERE id = $1
        RETURNING call_version`,
      [ticketId, counterId],
    );
    await this.pool.query(
      `INSERT INTO notification_outbox (ticket_id, call_version)
       VALUES ($1, $2)`,
      [ticketId, called.rows[0].call_version],
    );
    return this.findTicketById(ticketId);
  }

  // Naive cancel: no "AND status = 'WAITING'", so it can overwrite a ticket that was just CALLED.
  async cancelWaitingTicket(ticketId: string): Promise<Ticket | null> {
    const result = await this.pool.query(
      `UPDATE tickets
          SET status = 'CANCELED', canceled_at = now()
        WHERE id = $1
        RETURNING id`,
      [ticketId],
    );
    return result.rows[0] ? this.findTicketById(ticketId) : null;
  }
}
