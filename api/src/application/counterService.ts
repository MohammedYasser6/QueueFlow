// CounterService: the employee's use cases - call the next ticket (FR-06), start and complete
// service (FR-07), and the counter overview for the employee page.
// Layer: application. Uses only domain rules and ports; counter ownership is checked here.
import type { Counter, CounterRepository, Ticket, TicketRepository } from '../domain/ports';
import { assertCounterCanCallNext } from '../domain/queuePolicies';
import { assertTransition, InvalidTransitionError, type TicketStatus } from '../domain/ticketStateMachine';
import { NotYourCounterError, TicketNotFoundError } from './applicationErrors';

// What an employee sees about the ticket at their counter.
export interface EmployeeTicketView {
  id: string;
  ticketNumber: number;
  status: TicketStatus;
  studentUsername: string | null;
  counterName: string | null;
}

export interface CounterOverview {
  counter: { id: number; name: string; active: boolean } | null;
  currentTicket: EmployeeTicketView | null;
  waitingCount: number;
}

function toEmployeeView(ticket: Ticket): EmployeeTicketView {
  return {
    id: ticket.id,
    ticketNumber: ticket.ticketNumber,
    status: ticket.status,
    studentUsername: ticket.studentUsername,
    counterName: ticket.counterName,
  };
}

export class CounterService {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly counters: CounterRepository,
  ) {}

  // Returns null when nobody is waiting.
  async callNextTicket(employeeId: number, counterId: number): Promise<EmployeeTicketView | null> {
    const counter = await this.requireOwnCounter(employeeId, counterId);
    const current = await this.tickets.findActiveTicketForCounter(counter.id);
    assertCounterCanCallNext({ active: counter.active, hasActiveTicket: current !== null });

    const called = await this.tickets.callNextWaitingTicket(counter.id);
    return called ? toEmployeeView(called) : null;
  }

  async startService(employeeId: number, ticketId: string): Promise<EmployeeTicketView> {
    const { ticket, counter } = await this.requireTicketAtMyCounter(employeeId, ticketId);
    assertTransition(ticket.status, 'IN_SERVICE');

    const started = await this.tickets.startCalledTicket(ticket.id, counter.id);
    if (!started) {
      throw await this.currentStatusError(ticket, 'IN_SERVICE');
    }
    return toEmployeeView(started);
  }

  async completeService(employeeId: number, ticketId: string): Promise<EmployeeTicketView> {
    const { ticket, counter } = await this.requireTicketAtMyCounter(employeeId, ticketId);
    assertTransition(ticket.status, 'COMPLETED');

    const completed = await this.tickets.completeInServiceTicket(ticket.id, counter.id);
    if (!completed) {
      throw await this.currentStatusError(ticket, 'COMPLETED');
    }
    return toEmployeeView(completed);
  }

  async getMyCounterOverview(employeeId: number): Promise<CounterOverview> {
    const waitingCount = await this.tickets.countWaitingTickets();
    const counter = await this.counters.findCounterForEmployee(employeeId);
    if (!counter) {
      return { counter: null, currentTicket: null, waitingCount };
    }
    const current = await this.tickets.findActiveTicketForCounter(counter.id);
    return {
      counter: { id: counter.id, name: counter.name, active: counter.active },
      currentTicket: current ? toEmployeeView(current) : null,
      waitingCount,
    };
  }

  // [QA-03] Why: the counter id comes from the URL, so we check it really is this employee's counter.
  private async requireOwnCounter(employeeId: number, counterId: number): Promise<Counter> {
    const counter = await this.counters.findCounterById(counterId);
    if (!counter || counter.employeeId !== employeeId) {
      throw new NotYourCounterError();
    }
    return counter;
  }

  // [QA-03] Why: an employee may only start or complete the ticket at their own counter.
  private async requireTicketAtMyCounter(employeeId: number, ticketId: string) {
    const ticket = await this.tickets.findTicketById(ticketId);
    if (!ticket) {
      throw new TicketNotFoundError();
    }
    const counter = await this.counters.findCounterForEmployee(employeeId);
    if (!counter || ticket.counterId !== counter.id) {
      throw new NotYourCounterError();
    }
    return { ticket, counter };
  }

  // The compare-and-set update matched no row: someone changed the ticket first. Report its real status.
  private async currentStatusError(ticket: Ticket, wanted: TicketStatus): Promise<InvalidTransitionError> {
    const current = await this.tickets.findTicketById(ticket.id);
    return new InvalidTransitionError(current?.status ?? ticket.status, wanted);
  }
}
