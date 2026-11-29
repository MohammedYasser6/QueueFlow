// Simple in-memory versions of the domain ports, used by the service unit tests.
// They show that the application services depend only on the ports, not on PostgreSQL.
import type {
  OfficeRepository,
  PasswordChecker,
  SessionRepository,
  Ticket,
  TicketRepository,
  User,
  UserRepository,
  UserWithPasswordHash,
} from '../../src/domain/ports';
import type { OfficeState } from '../../src/domain/queuePolicies';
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
