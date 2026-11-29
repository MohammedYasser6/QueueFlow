// PostgreSQL implementation of TicketRepository: all SQL for reading, creating and cancelling tickets.
// Layer: adapters (PostgreSQL). The locking and unique-index handling are visible here on purpose.
import type pg from 'pg';
import type { Ticket, TicketRepository } from '../../domain/ports';

// Columns every ticket query returns, joined with the counter name.
const TICKET_SELECT = `
  SELECT t.id, t.ticket_number, t.student_id, t.status, t.counter_id,
         c.name AS counter_name, t.call_version, t.created_at
    FROM tickets t
    LEFT JOIN counters c ON c.id = t.counter_id`;

const UNIQUE_VIOLATION = '23505';

// Ticket ids are UUIDs. Anything else cannot exist, so we answer "not found" without
// sending a malformed value to PostgreSQL (which would raise an error instead).
const UUID_FORMAT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toTicket(row: Record<string, any>): Ticket {
  return {
    id: row.id,
    ticketNumber: row.ticket_number,
    studentId: row.student_id,
    status: row.status,
    counterId: row.counter_id,
    counterName: row.counter_name ?? null,
    callVersion: row.call_version,
    createdAt: row.created_at,
  };
}

export class PostgresTicketRepository implements TicketRepository {
  constructor(private readonly pool: pg.Pool) {}

  async findActiveTicketForStudent(studentId: number): Promise<Ticket | null> {
    const result = await this.pool.query(
      `${TICKET_SELECT}
        WHERE t.student_id = $1
          AND t.status IN ('WAITING', 'CALLED', 'IN_SERVICE')`,
      [studentId],
    );
    return result.rows[0] ? toTicket(result.rows[0]) : null;
  }

  async findTicketById(ticketId: string): Promise<Ticket | null> {
    if (!UUID_FORMAT.test(ticketId)) {
      return null;
    }
    const result = await this.pool.query(`${TICKET_SELECT} WHERE t.id = $1`, [ticketId]);
    return result.rows[0] ? toTicket(result.rows[0]) : null;
  }

  async countPeopleAhead(ticketNumber: number): Promise<number> {
    const result = await this.pool.query(
      `SELECT count(*)::int AS ahead
         FROM tickets
        WHERE status = 'WAITING'
          AND ticket_number < $1`,
      [ticketNumber],
    );
    return result.rows[0].ahead;
  }

  async insertWaitingTicket(studentId: number): Promise<Ticket | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Lock the single office row so ticket numbers are handed out one at a time, in order.
      const office = await client.query(
        `SELECT next_ticket_number
           FROM office_settings
          WHERE id = 1
            FOR UPDATE`,
      );
      const ticketNumber: number = office.rows[0].next_ticket_number;

      const inserted = await client.query(
        `INSERT INTO tickets (ticket_number, student_id, status)
         VALUES ($1, $2, 'WAITING')
         RETURNING id, ticket_number, student_id, status, counter_id, call_version, created_at`,
        [ticketNumber, studentId],
      );
      await client.query(
        `UPDATE office_settings
            SET next_ticket_number = next_ticket_number + 1
          WHERE id = 1`,
      );
      await client.query('COMMIT');
      return toTicket(inserted.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK');
      // [QA-02] Why: the partial unique index one_active_ticket_per_student refused a second
      // active ticket (a racing duplicate join). Not an error for the caller: it means "already joined".
      if (isDuplicateActiveTicket(error)) {
        return null;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async cancelWaitingTicket(ticketId: string): Promise<Ticket | null> {
    // [QA-02] Why: compare-and-set. "AND status = 'WAITING'" means a ticket that was called a
    // moment ago is never overwritten; the update simply matches no row.
    const result = await this.pool.query(
      `UPDATE tickets
          SET status = 'CANCELED', canceled_at = now()
        WHERE id = $1
          AND status = 'WAITING'
        RETURNING id, ticket_number, student_id, status, counter_id, call_version, created_at`,
      [ticketId],
    );
    return result.rows[0] ? toTicket(result.rows[0]) : null;
  }
}

function isDuplicateActiveTicket(error: unknown): boolean {
  const pgError = error as { code?: string; constraint?: string };
  return pgError.code === UNIQUE_VIOLATION && pgError.constraint === 'one_active_ticket_per_student';
}
