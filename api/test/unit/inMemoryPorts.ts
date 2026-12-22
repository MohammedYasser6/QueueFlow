// Simple in-memory versions of the domain ports, used by the service unit tests.
// They show that the application services depend only on the ports, not on PostgreSQL.
import type {
  AlertTicket,
  Counter,
  CounterRepository,
  EmailPort,
  OfficeRepository,
  OutboxRepository,
  PendingAlert,
  Role,
  SendResult,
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

export interface InMemoryOutboxRow extends PendingAlert {
  status: 'PENDING' | 'SENT' | 'SUPPRESSED' | 'FAILED';
  lastDelayMs: number | null;
  lastReason: string | null;
}

// Outbox in memory. Every row counts as "due" so each test controls exactly one attempt per pass.
export class InMemoryOutboxRepository implements OutboxRepository {
  rows: InMemoryOutboxRow[] = [];
  ticketsById = new Map<string, AlertTicket>();

  addAlert(alert: PendingAlert, ticket: AlertTicket | null) {
    this.rows.push({ ...alert, status: 'PENDING', lastDelayMs: null, lastReason: null });
    if (ticket) {
      this.ticketsById.set(alert.ticketId, ticket);
    }
  }

  async findDueAlerts(limit: number) {
    return this.rows.filter((r) => r.status === 'PENDING').slice(0, limit).map((r) => ({ ...r }));
  }

  async findAlertTicket(ticketId: string) {
    return this.ticketsById.get(ticketId) ?? null;
  }

  private row(outboxId: number) {
    return this.rows.find((r) => r.outboxId === outboxId)!;
  }

  async markSent(outboxId: number) {
    this.row(outboxId).status = 'SENT';
    this.row(outboxId).attempts += 1;
  }

  async markSuppressed(outboxId: number, reason: string) {
    this.row(outboxId).status = 'SUPPRESSED';
    this.row(outboxId).lastReason = reason;
  }

  async scheduleRetry(outboxId: number, delayMs: number, reason: string) {
    this.row(outboxId).attempts += 1;
    this.row(outboxId).lastDelayMs = delayMs;
    this.row(outboxId).lastReason = reason;
  }

  async markFailed(outboxId: number, reason: string) {
    this.row(outboxId).status = 'FAILED';
    this.row(outboxId).attempts += 1;
    this.row(outboxId).lastReason = reason;
  }
}

// EmailPort test double: answers with whatever result the test sets, and records what it was asked to send.
export class ScriptedEmailSender implements EmailPort {
  sent: string[] = [];
  nextResult: SendResult = { outcome: 'ACCEPTED', providerRef: 'test-1' };

  async send(alert: { to: string }) {
    if (this.nextResult.outcome === 'ACCEPTED') {
      this.sent.push(alert.to);
    }
    return this.nextResult;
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

  async listCounters() {
    return this.counters;
  }

  async setCounterActive(counterId: number, active: boolean) {
    const counter = await this.findCounterById(counterId);
    if (counter) counter.active = active;
    return counter;
  }

  // Mimics the unique index: one employee can only work at one counter.
  async assignEmployee(counterId: number, employeeId: number | null) {
    const other = this.counters.find((c) => employeeId !== null && c.employeeId === employeeId);
    if (other && other.id !== counterId) return null;
    const counter = await this.findCounterById(counterId);
    if (counter) counter.employeeId = employeeId;
    return counter;
  }
}

export class InMemoryOfficeRepository implements OfficeRepository {
  constructor(public state: OfficeState = { entryOpen: true }) {}

  async getOfficeSettings() {
    return this.state;
  }

  async setEntryOpen(entryOpen: boolean) {
    this.state = { entryOpen };
    return this.state;
  }
}

export class InMemoryUserRepository implements UserRepository {
  constructor(private readonly users: UserWithPasswordHash[]) {}

  async findUserByUsername(username: string) {
    return this.users.find((u) => u.username === username) ?? null;
  }

  async findUserById(userId: number) {
    const found = this.users.find((u) => u.id === userId);
    if (!found) return null;
    const { passwordHash: _hidden, ...user } = found;
    return user;
  }

  async listUsers() {
    return this.users.map(({ passwordHash: _hidden, ...user }) => user);
  }

  async updateUserRole(userId: number, role: Role) {
    const found = this.users.find((u) => u.id === userId)!;
    found.role = role;
    return (await this.findUserById(userId))!;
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
