// Ports: the interfaces the application services need from the outside world (database, password check).
// Layer: domain. Adapters implement these; services only see these interfaces, never SQL or libraries.
import type { OfficeState } from './queuePolicies';
import type { TicketStatus } from './ticketStateMachine';

export type Role = 'STUDENT' | 'EMPLOYEE' | 'MANAGER';

export interface User {
  id: number;
  username: string;
  email: string;
  role: Role;
}

export interface UserWithPasswordHash extends User {
  passwordHash: string;
}

export interface Ticket {
  id: string;
  ticketNumber: number;
  studentId: number;
  // Only shown to staff, so they can confirm who is at the counter. Never sent to other students.
  studentUsername: string | null;
  status: TicketStatus;
  counterId: number | null;
  counterName: string | null;
  callVersion: number;
  createdAt: Date;
}

export interface Counter {
  id: number;
  name: string;
  active: boolean;
  employeeId: number | null;
}

export interface UserRepository {
  findUserByUsername(username: string): Promise<UserWithPasswordHash | null>;
  findUserById(userId: number): Promise<User | null>;
  listUsers(): Promise<User[]>;
  updateUserRole(userId: number, role: Role): Promise<User>;
}

export interface SessionRepository {
  createSession(sessionId: string, userId: number, expiresAt: Date): Promise<void>;
  // Returns the user only if the session exists and has not expired at `now`.
  findUserBySessionId(sessionId: string, now: Date): Promise<User | null>;
  deleteSession(sessionId: string): Promise<void>;
}

export interface OfficeRepository {
  getOfficeSettings(): Promise<OfficeState>;
  setEntryOpen(entryOpen: boolean): Promise<OfficeState>;
}

export interface TicketRepository {
  findActiveTicketForStudent(studentId: number): Promise<Ticket | null>;
  findTicketById(ticketId: string): Promise<Ticket | null>;
  countPeopleAhead(ticketNumber: number): Promise<number>;
  // Returns null if the student already has an active ticket (the database refused a second one).
  insertWaitingTicket(studentId: number): Promise<Ticket | null>;
  // Returns null if the ticket was no longer WAITING when the update ran.
  cancelWaitingTicket(ticketId: string): Promise<Ticket | null>;

  findActiveTicketForCounter(counterId: number): Promise<Ticket | null>;
  countWaitingTickets(): Promise<number>;
  // Atomically gives the earliest WAITING ticket to this counter. Returns null if nobody is waiting.
  // Throws CounterBusyError if the counter already holds an active ticket.
  callNextWaitingTicket(counterId: number): Promise<Ticket | null>;
  // Return null if the ticket was not in the expected status at this counter when the update ran.
  startCalledTicket(ticketId: string, counterId: number): Promise<Ticket | null>;
  completeInServiceTicket(ticketId: string, counterId: number): Promise<Ticket | null>;
}

export interface CounterRepository {
  findCounterById(counterId: number): Promise<Counter | null>;
  findCounterForEmployee(employeeId: number): Promise<Counter | null>;
  listCounters(): Promise<Counter[]>;
  // Returns null if the counter does not exist.
  setCounterActive(counterId: number, active: boolean): Promise<Counter | null>;
  // Returns null if the employee already works at another counter (the database refused it).
  assignEmployee(counterId: number, employeeId: number | null): Promise<Counter | null>;
}

export interface PasswordChecker {
  matches(plainPassword: string, passwordHash: string): Promise<boolean>;
}

// ---------- Notifications (FR-10, QA-04, QA-06) ----------

// The only thing the worker knows about email providers (design section 6.4, ADR-006).
// [QA-06] Why: a new provider is a new class implementing this interface; nothing else changes.
export interface EmailPort {
  send(alert: {
    to: string;
    ticketNumber: number;
    counterName: string;
    idempotencyKey: string;
  }): Promise<SendResult>;
}

export type SendResult =
  | { outcome: 'ACCEPTED'; providerRef?: string }
  | { outcome: 'RETRYABLE_FAILURE'; reason: string } // timeout, 429, 5xx
  | { outcome: 'PERMANENT_FAILURE'; reason: string }; // other 4xx: invalid recipient, bad key

// One row of notification_outbox that is due to be (re)tried.
export interface PendingAlert {
  outboxId: number;
  ticketId: string;
  callVersion: number;
  attempts: number;
  createdAt: Date;
}

// What the worker needs to know about the alert's ticket right now.
export interface AlertTicket {
  status: TicketStatus;
  callVersion: number;
  ticketNumber: number;
  counterName: string | null;
  studentEmail: string;
}

export interface OutboxRepository {
  findDueAlerts(limit: number): Promise<PendingAlert[]>;
  findAlertTicket(ticketId: string): Promise<AlertTicket | null>;
  markSent(outboxId: number, providerRef: string | undefined): Promise<void>;
  markSuppressed(outboxId: number, reason: string): Promise<void>;
  scheduleRetry(outboxId: number, delayMs: number, reason: string): Promise<void>;
  markFailed(outboxId: number, reason: string): Promise<void>;
}
