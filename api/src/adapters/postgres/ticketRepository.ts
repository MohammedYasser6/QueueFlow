// PostgreSQL implementation of TicketRepository: all SQL for reading, creating and cancelling tickets.
// Layer: adapters (PostgreSQL). The locking and unique-index handling are visible here on purpose.
import type pg from 'pg';
import type { Ticket, TicketRepository } from '../../domain/ports';
import { CounterBusyError } from '../../domain/queuePolicies';

// Columns every ticket query returns, joined with the counter name and the student's username.
const TICKET_SELECT = `
  SELECT t.id, t.ticket_number, t.student_id, u.username AS student_username, t.status,
         t.counter_id, c.name AS counter_name, t.call_version, t.created_at
    FROM tickets t
    JOIN users u ON u.id = t.student_id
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
    studentUsername: row.student_username ?? null,
    status: row.status,
    counterId: row.counter_id,
    counterName: row.counter_name ?? null,
    callVersion: row.call_version,
    createdAt: row.created_at,
  };
}

export class PostgresTicketRepository implements TicketRepository {
  // protected: the QA-only variants (naiveTicketRepository, inlineEmailTicketRepository) reuse it.
  constructor(protected readonly pool: pg.Pool) {}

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

  async findActiveTicketForCounter(counterId: number): Promise<Ticket | null> {
    const result = await this.pool.query(
      `${TICKET_SELECT}
        WHERE t.counter_id = $1
          AND t.status IN ('CALLED', 'IN_SERVICE')`,
      [counterId],
    );
    return result.rows[0] ? toTicket(result.rows[0]) : null;
  }

  async countWaitingTickets(): Promise<number> {
    const result = await this.pool.query(
      `SELECT count(*)::int AS waiting
         FROM tickets
        WHERE status = 'WAITING'`,
    );
    return result.rows[0].waiting;
  }

  async callNextWaitingTicket(counterId: number): Promise<Ticket | null> {
    const client = await this.pool.connect();
    let calledTicketId: string | null = null;
    try {
      await client.query('BEGIN');
      // [QA-02] Why: FOR UPDATE SKIP LOCKED so two counters never get the same ticket. The first
      // counter locks the earliest WAITING row; the second skips it and takes the next one.
      const next = await client.query(
        `SELECT id
           FROM tickets
          WHERE status = 'WAITING'
          ORDER BY ticket_number
          LIMIT 1
            FOR UPDATE SKIP LOCKED`,
      );
      if (next.rows[0]) {
        calledTicketId = next.rows[0].id;
        const called = await client.query(
          `UPDATE tickets
              SET status = 'CALLED', counter_id = $2, call_version = call_version + 1, called_at = now()
            WHERE id = $1
              AND status = 'WAITING'
            RETURNING call_version`,
          [calledTicketId, counterId],
        );
        // [QA-04] Why: transactional outbox. The alert row is written in the SAME transaction as
        // CALLED, so if the API crashes right after answering, the alert is already safe in the
        // database. Email itself is sent later by the worker, never inside this request.
        await client.query(
          `INSERT INTO notification_outbox (ticket_id, call_version)
           VALUES ($1, $2)`,
          [calledTicketId, called.rows[0].call_version],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      // [QA-02] Why: safety net. If the same counter called twice at once, the unique index
      // one_active_ticket_per_counter refuses the second CALLED ticket.
      if (isUniqueViolation(error, 'one_active_ticket_per_counter')) {
        throw new CounterBusyError();
      }
      throw error;
    } finally {
      client.release();
    }
    return calledTicketId ? this.findTicketById(calledTicketId) : null;
  }

  async startCalledTicket(ticketId: string, counterId: number): Promise<Ticket | null> {
    // [QA-02] Why: compare-and-set. Only a ticket that is still CALLED at this counter can start.
    const result = await this.pool.query(
      `UPDATE tickets
          SET status = 'IN_SERVICE', started_at = now()
        WHERE id = $1
          AND counter_id = $2
          AND status = 'CALLED'
        RETURNING id`,
      [ticketId, counterId],
    );
    return result.rows[0] ? this.findTicketById(ticketId) : null;
  }

  async completeInServiceTicket(ticketId: string, counterId: number): Promise<Ticket | null> {
    // [QA-02] Why: compare-and-set. Only a ticket that is IN_SERVICE at this counter can complete.
    const result = await this.pool.query(
      `UPDATE tickets
          SET status = 'COMPLETED', completed_at = now()
        WHERE id = $1
          AND counter_id = $2
          AND status = 'IN_SERVICE'
        RETURNING id`,
      [ticketId, counterId],
    );
    return result.rows[0] ? this.findTicketById(ticketId) : null;
  }
}

function isUniqueViolation(error: unknown, indexName: string): boolean {
  const pgError = error as { code?: string; constraint?: string };
  return pgError.code === UNIQUE_VIOLATION && pgError.constraint === indexName;
}

function isDuplicateActiveTicket(error: unknown): boolean {
  return isUniqueViolation(error, 'one_active_ticket_per_student');
}
