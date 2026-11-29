// Ticket state machine: the only place that decides which status changes are allowed.
// Layer: domain (pure rules, no I/O, imports nothing outside domain).

export type TicketStatus =
  | 'WAITING'
  | 'CALLED'
  | 'IN_SERVICE'
  | 'COMPLETED'
  | 'CANCELED'
  | 'NO_SHOW';

// [QA-02] Why: one explicit table of legal moves, so every service checks the same rules
// and an invalid transition (e.g. COMPLETED -> WAITING) can never be committed.
const ALLOWED_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  WAITING: ['CALLED', 'CANCELED'],
  CALLED: ['IN_SERVICE', 'NO_SHOW'],
  IN_SERVICE: ['COMPLETED'],
  COMPLETED: [],
  CANCELED: [],
  NO_SHOW: [],
};

// Statuses that still hold a place in the queue or at a counter.
const ACTIVE_STATUSES: TicketStatus[] = ['WAITING', 'CALLED', 'IN_SERVICE'];

export class InvalidTransitionError extends Error {
  readonly code = 'INVALID_TRANSITION';

  constructor(from: TicketStatus, to: TicketStatus) {
    super(`Ticket is ${from} and cannot become ${to}`);
  }
}

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: TicketStatus, to: TicketStatus): void {
  if (!canTransition(from, to)) {
    throw new InvalidTransitionError(from, to);
  }
}

export function isActiveStatus(status: TicketStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

export function allStatuses(): TicketStatus[] {
  return Object.keys(ALLOWED_TRANSITIONS) as TicketStatus[];
}
