// Unit tests for QueueService with in-memory ports (no database).
import { beforeEach, describe, expect, it } from 'vitest';
import { NoActiveTicketError, TicketNotFoundError } from '../../src/application/applicationErrors';
import { QueueService } from '../../src/application/queueService';
import { EntryClosedError } from '../../src/domain/queuePolicies';
import { InvalidTransitionError } from '../../src/domain/ticketStateMachine';
import { InMemoryOfficeRepository, InMemoryTicketRepository } from './inMemoryPorts';

const STUDENT_A = 1;
const STUDENT_B = 2;

let tickets: InMemoryTicketRepository;
let office: InMemoryOfficeRepository;
let queue: QueueService;

beforeEach(() => {
  tickets = new InMemoryTicketRepository();
  office = new InMemoryOfficeRepository({ entryOpen: true });
  queue = new QueueService(tickets, office);
});

describe('joinQueue (FR-03)', () => {
  it('creates a WAITING ticket for a student without one', async () => {
    const result = await queue.joinQueue(STUDENT_A);
    expect(result.created).toBe(true);
    expect(result.ticket.status).toBe('WAITING');
    expect(result.ticket.peopleAhead).toBe(0);
  });

  it('is idempotent: a repeated join returns the same ticket and creates nothing', async () => {
    const first = await queue.joinQueue(STUDENT_A);
    const second = await queue.joinQueue(STUDENT_A);
    expect(second.created).toBe(false);
    expect(second.ticket.id).toBe(first.ticket.id);
    expect(tickets.tickets).toHaveLength(1);
  });

  it('rejects a new join when entry is closed', async () => {
    office.state = { entryOpen: false };
    await expect(queue.joinQueue(STUDENT_A)).rejects.toThrow(EntryClosedError);
  });

  it('still returns an existing ticket when entry is closed (closing keeps tickets)', async () => {
    const first = await queue.joinQueue(STUDENT_A);
    office.state = { entryOpen: false };
    const again = await queue.joinQueue(STUDENT_A);
    expect(again.ticket.id).toBe(first.ticket.id);
  });
});

describe('getMyTicket (FR-04)', () => {
  it('counts the WAITING tickets ahead of mine', async () => {
    await queue.joinQueue(STUDENT_A);
    await queue.joinQueue(STUDENT_B);
    const mine = await queue.getMyTicket(STUDENT_B);
    expect(mine.peopleAhead).toBe(1);
  });

  it('reports NO_ACTIVE_TICKET when the student has none', async () => {
    await expect(queue.getMyTicket(STUDENT_A)).rejects.toThrow(NoActiveTicketError);
  });
});

describe('cancelTicket (FR-05)', () => {
  it('cancels my own WAITING ticket', async () => {
    const { ticket } = await queue.joinQueue(STUDENT_A);
    const canceled = await queue.cancelTicket(STUDENT_A, ticket.id);
    expect(canceled.status).toBe('CANCELED');
  });

  it("answers 'not found' for another student's ticket and changes nothing", async () => {
    const { ticket } = await queue.joinQueue(STUDENT_A);
    await expect(queue.cancelTicket(STUDENT_B, ticket.id)).rejects.toThrow(TicketNotFoundError);
    expect(tickets.tickets[0].status).toBe('WAITING');
  });

  it("answers 'not found' for an unknown ticket id", async () => {
    await expect(queue.cancelTicket(STUDENT_A, 'no-such-id')).rejects.toThrow(TicketNotFoundError);
  });

  it('rejects cancelling a ticket that was already called', async () => {
    const { ticket } = await queue.joinQueue(STUDENT_A);
    tickets.tickets[0].status = 'CALLED';
    await expect(queue.cancelTicket(STUDENT_A, ticket.id)).rejects.toThrow(InvalidTransitionError);
  });
});
