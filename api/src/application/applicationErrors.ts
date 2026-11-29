// Errors raised by the application services. Each has a machine-readable code that the
// http error handler turns into a status code (design section 6.2).
// Layer: application.

export class InvalidCredentialsError extends Error {
  readonly code = 'INVALID_CREDENTIALS';

  constructor() {
    super('Wrong username or password');
  }
}

// [QA-03] Why: used both for "does not exist" and "belongs to someone else", so a student
// cannot tell the difference and cannot probe other students' ticket ids.
export class TicketNotFoundError extends Error {
  readonly code = 'TICKET_NOT_FOUND';

  constructor() {
    super('Ticket not found');
  }
}

// [QA-03] Why: an employee may only act at the counter they are assigned to.
export class NotYourCounterError extends Error {
  readonly code = 'NOT_YOUR_COUNTER';

  constructor() {
    super('You are not assigned to this counter');
  }
}

export class NoActiveTicketError extends Error {
  readonly code = 'NO_ACTIVE_TICKET';

  constructor() {
    super('You have no active ticket');
  }
}
