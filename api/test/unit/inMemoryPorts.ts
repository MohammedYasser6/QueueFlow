// Simple in-memory versions of the domain ports, used by the service unit tests.
// They show that the application services depend only on the ports, not on PostgreSQL.
import type {
  Counter,
  CounterRepository,
  OfficeRepository,
  PasswordChecker,
  SessionRepository,
  Ticket,
  TicketRepository,
  User,
  UserRepository,
  UserWithPasswordHash,
} from '../../src/domain/ports';
import { CounterBusyError, type OfficeState } from '../../src/domain/queuePolicies';
import { isActiveStatus } from '../../src/domain/ticketStateMachine';

export class InMemoryTicketRepository implements TicketRepository {
  tickets: Ticket[] = [];
  private nextNumber = 1;

  async findActiveTicketForStudent(studentId: number) {
    return this.tickets.find((t) => t.studentId === studentId && isActiveStatus(t.status)) ?? null;
  }

  async findTicketById(ticketId: string) {
    return this.tickets.find((t) => t.id === ticketId) ?? null;
  }

  async countPeopleAhead(ticketNumber: number) {
    return this.tickets.filter((t) => t.status === 'WAITING' && t.ticketNumber < ticketNumber).length;
  }

  // Mimics the unique index: refuses a second active ticket for the same student.
  async insertWaitingTicket(studentId: number) {
    if (await this.findActiveTicketForStudent(studentId)) {
      return null;
    }
    const ticket: Ticket = {
      id: `ticket-${this.nextNumber}`,
      ticketNumber: this.nextNumber++,
      studentId,
      studentUsername: `student${studentId}`,
      status: 'WAITING',
      counterId: null,
      counterName: null,
      callVersion: 0,
      createdAt: new Date(),
    };
    this.tickets.push(ticket);
    return ticket;
  }

  // Mimics the compare-and-set update: only a WAITING ticket can be canceled.
  async cancelWaitingTicket(ticketId: string) {
    const ticket = await this.findTicketById(ticketId);
    if (!ticket || ticket.status !== 'WAITING') {
      return null;
    }
    ticket.status = 'CANCELED';
    return ticket;
  }

  async findActiveTicketForCounter(counterId: number) {
    return (
      this.tickets.find(
        (t) => t.counterId === counterId && (t.status === 'CALLED' || t.status === 'IN_SERVICE'),
      ) ?? null
    );
  }

  async countWaitingTickets() {
    return this.tickets.filter((t) => t.status === 'WAITING').length;
  }

  // Mimics the SQL: earliest WAITING ticket goes to the counter; one active ticket per counter.
  async callNextWaitingTicket(counterId: number) {
    if (await this.findActiveTicketForCounter(counterId)) {
      throw new CounterBusyError();
    }
    const waiting = this.tickets
      .filter((t) => t.status === 'WAITING')
      .sort((a, b) => a.ticketNumber - b.ticketNumber);
    const next = waiting[0];
    if (!next) {
      return null;
    }
    next.status = 'CALLED';
    next.counterId = counterId;
    next.counterName = `Counter ${counterId}`;
    next.callVersion += 1;
    return next;
  }

  async startCalledTicket(ticketId: string, counterId: number) {
    const ticket = await this.findTicketById(ticketId);
    if (!ticket || ticket.status !== 'CALLED' || ticket.counterId !== counterId) {
      return null;
    }
    ticket.status = 'IN_SERVICE';
    return ticket;
  }

  async completeInServiceTicket(ticketId: string, counterId: number) {
    const ticket = await this.findTicketById(ticketId);
    if (!ticket || ticket.status !== 'IN_SERVICE' || ticket.counterId !== counterId) {
      return null;
    }
    ticket.status = 'COMPLETED';
    return ticket;
  }
}

export class InMemoryCounterRepository implements CounterRepository {
  constructor(public counters: Counter[]) {}

  async findCounterById(counterId: number) {
    return this.counters.find((c) => c.id === counterId) ?? null;
  }

  async findCounterForEmployee(employeeId: number) {
    return this.counters.find((c) => c.employeeId === employeeId) ?? null;
  }
}

export class InMemoryOfficeRepository implements OfficeRepository {
  constructor(public state: OfficeState = { entryOpen: true }) {}

  async getOfficeSettings() {
    return this.state;
  }
}

export class InMemoryUserRepository implements UserRepository {
  constructor(private readonly users: UserWithPasswordHash[]) {}

  async findUserByUsername(username: string) {
    return this.users.find((u) => u.username === username) ?? null;
  }
}

export class InMemorySessionRepository implements SessionRepository {
  sessions = new Map<string, { user: User; expiresAt: Date }>();

  constructor(private readonly users: UserWithPasswordHash[]) {}

  async createSession(sessionId: string, userId: number, expiresAt: Date) {
    const found = this.users.find((u) => u.id === userId)!;
    const { passwordHash: _hidden, ...user } = found;
    this.sessions.set(sessionId, { user, expiresAt });
  }

  async findUserBySessionId(sessionId: string, now: Date) {
    const session = this.sessions.get(sessionId);
    if (!session || session.expiresAt <= now) {
      return null;
    }
    return session.user;
  }

  async deleteSession(sessionId: string) {
    this.sessions.delete(sessionId);
  }
}

// Test double: the "hash" is just "hashed:" + password.
export class PlainPasswordChecker implements PasswordChecker {
  async matches(plainPassword: string, passwordHash: string) {
    return passwordHash === `hashed:${plainPassword}`;
  }
}
