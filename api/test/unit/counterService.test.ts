// Unit tests for CounterService with in-memory ports (no database).
import { beforeEach, describe, expect, it } from 'vitest';
import { NotYourCounterError, TicketNotFoundError } from '../../src/application/applicationErrors';
import { CounterService } from '../../src/application/counterService';
import { QueueService } from '../../src/application/queueService';
import { CounterBusyError, CounterInactiveError } from '../../src/domain/queuePolicies';
import { InvalidTransitionError } from '../../src/domain/ticketStateMachine';
import { InMemoryCounterRepository, InMemoryOfficeRepository, InMemoryTicketRepository } from './inMemoryPorts';

const EMPLOYEE_1 = 6;
const EMPLOYEE_2 = 7;
const MANAGER = 8;

let tickets: InMemoryTicketRepository;
let counterRepo: InMemoryCounterRepository;
let queue: QueueService;
let counters: CounterService;

beforeEach(() => {
  tickets = new InMemoryTicketRepository();
  counterRepo = new InMemoryCounterRepository([
    { id: 1, name: 'Counter 1', active: true, employeeId: EMPLOYEE_1 },
    { id: 2, name: 'Counter 2', active: true, employeeId: EMPLOYEE_2 },
  ]);
  queue = new QueueService(tickets, new InMemoryOfficeRepository());
  counters = new CounterService(tickets, counterRepo);
});

async function studentsJoin(...studentIds: number[]) {
  for (const id of studentIds) {
    await queue.joinQueue(id);
  }
}

describe('callNextTicket (FR-06)', () => {
  it('calls the earliest WAITING ticket (FIFO)', async () => {
    await studentsJoin(1, 2);
    const called = await counters.callNextTicket(EMPLOYEE_1, 1);
    expect(called?.ticketNumber).toBe(1);
    expect(called?.status).toBe('CALLED');
    expect(called?.counterName).toBe('Counter 1');
  });

  it('gives two counters two different tickets', async () => {
    await studentsJoin(1, 2);
    const first = await counters.callNextTicket(EMPLOYEE_1, 1);
    const second = await counters.callNextTicket(EMPLOYEE_2, 2);
    expect(first?.id).not.toBe(second?.id);
  });

  it('returns null when nobody is waiting', async () => {
    expect(await counters.callNextTicket(EMPLOYEE_1, 1)).toBeNull();
  });

  it('rejects calling next while the counter still has a ticket', async () => {
    await studentsJoin(1, 2);
    await counters.callNextTicket(EMPLOYEE_1, 1);
    await expect(counters.callNextTicket(EMPLOYEE_1, 1)).rejects.toThrow(CounterBusyError);
  });

  it('rejects calling next on a paused counter', async () => {
    await studentsJoin(1);
    counterRepo.counters[0].active = false;
    await expect(counters.callNextTicket(EMPLOYEE_1, 1)).rejects.toThrow(CounterInactiveError);
  });

  it("rejects calling next on another employee's counter", async () => {
    await studentsJoin(1);
    await expect(counters.callNextTicket(EMPLOYEE_1, 2)).rejects.toThrow(NotYourCounterError);
    expect(tickets.tickets[0].status).toBe('WAITING');
  });
});

describe('startService and completeService (FR-07)', () => {
  it('moves CALLED -> IN_SERVICE -> COMPLETED', async () => {
    await studentsJoin(1);
    const called = await counters.callNextTicket(EMPLOYEE_1, 1);
    const started = await counters.startService(EMPLOYEE_1, called!.id);
    expect(started.status).toBe('IN_SERVICE');
    const completed = await counters.completeService(EMPLOYEE_1, called!.id);
    expect(completed.status).toBe('COMPLETED');
  });

  it('rejects completing a ticket that was never started', async () => {
    await studentsJoin(1);
    const called = await counters.callNextTicket(EMPLOYEE_1, 1);
    await expect(counters.completeService(EMPLOYEE_1, called!.id)).rejects.toThrow(InvalidTransitionError);
  });

  it("rejects starting another counter's ticket", async () => {
    await studentsJoin(1);
    const called = await counters.callNextTicket(EMPLOYEE_1, 1);
    await expect(counters.startService(EMPLOYEE_2, called!.id)).rejects.toThrow(NotYourCounterError);
    expect(tickets.tickets[0].status).toBe('CALLED');
  });

  it('answers not found for an unknown ticket', async () => {
    await expect(counters.startService(EMPLOYEE_1, 'no-such-id')).rejects.toThrow(TicketNotFoundError);
  });
});

describe('getMyCounterOverview', () => {
  it('shows my counter, its current ticket and the waiting count', async () => {
    await studentsJoin(1, 2, 3);
    await counters.callNextTicket(EMPLOYEE_1, 1);
    const overview = await counters.getMyCounterOverview(EMPLOYEE_1);
    expect(overview.counter?.name).toBe('Counter 1');
    expect(overview.currentTicket?.ticketNumber).toBe(1);
    expect(overview.waitingCount).toBe(2);
  });

  it('shows no counter for a manager', async () => {
    const overview = await counters.getMyCounterOverview(MANAGER);
    expect(overview.counter).toBeNull();
  });
});
