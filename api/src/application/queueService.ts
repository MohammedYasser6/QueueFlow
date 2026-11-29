// QueueService: the student's use cases - join the queue (FR-03), view my ticket (FR-04),
// cancel my waiting ticket (FR-05).
// Layer: application. Uses only domain rules and ports; ownership checks live here (ADR-005).
import type { OfficeRepository, Ticket, TicketRepository } from '../domain/ports';
import { assertEntryOpen } from '../domain/queuePolicies';
import { assertTransition, InvalidTransitionError, type TicketStatus } from '../domain/ticketStateMachine';
import { NoActiveTicketError, TicketNotFoundError } from './applicationErrors';

// What a student is allowed to see about their own ticket. No other student's data.
export interface MyTicketView {
  id: string;
  ticketNumber: number;
  status: TicketStatus;
  peopleAhead: number;
  counterName: string | null;
}

export interface JoinResult {
  ticket: MyTicketView;
  created: boolean;
}

export class QueueService {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly office: OfficeRepository,
  ) {}

  async joinQueue(studentId: number): Promise<JoinResult> {
    // [QA-02] Why: idempotent join - a retried or double-clicked join returns the ticket the
    // student already has instead of creating a second one.
    const existing = await this.tickets.findActiveTicketForStudent(studentId);
    if (existing) {
      return { ticket: await this.toView(existing), created: false };
    }

    assertEntryOpen(await this.office.getOfficeSettings());

    const created = await this.tickets.insertWaitingTicket(studentId);
    if (created) {
      return { ticket: await this.toView(created), created: true };
    }

    // [QA-02] Why: two joins raced; the unique index let only one insert win. Return that one.
    const winner = await this.tickets.findActiveTicketForStudent(studentId);
    if (!winner) {
      throw new Error('Join conflict but no active ticket found');
    }
    return { ticket: await this.toView(winner), created: false };
  }

  async getMyTicket(studentId: number): Promise<MyTicketView> {
    const ticket = await this.tickets.findActiveTicketForStudent(studentId);
    if (!ticket) {
      throw new NoActiveTicketError();
    }
    return this.toView(ticket);
  }

  async cancelTicket(studentId: number, ticketId: string): Promise<MyTicketView> {
    const ticket = await this.tickets.findTicketById(ticketId);
    // [QA-03] Why: someone else's ticket looks exactly like a missing one (404, not 403).
    if (!ticket || ticket.studentId !== studentId) {
      throw new TicketNotFoundError();
    }
    assertTransition(ticket.status, 'CANCELED');

    // [QA-02] Why: compare-and-set. If an employee called the ticket in the meantime,
    // the update matches no row and the cancel is rejected instead of overwriting CALLED.
    const canceled = await this.tickets.cancelWaitingTicket(ticketId);
    if (!canceled) {
      const current = await this.tickets.findTicketById(ticketId);
      throw new InvalidTransitionError(current?.status ?? ticket.status, 'CANCELED');
    }
    return this.toView(canceled);
  }

  private async toView(ticket: Ticket): Promise<MyTicketView> {
    const peopleAhead =
      ticket.status === 'WAITING' ? await this.tickets.countPeopleAhead(ticket.ticketNumber) : 0;
    return {
      id: ticket.id,
      ticketNumber: ticket.ticketNumber,
      status: ticket.status,
      peopleAhead,
      counterName: ticket.counterName,
    };
  }
}
