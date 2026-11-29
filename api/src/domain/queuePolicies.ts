// Queue policies: simple business rules about the office and its counters.
// Layer: domain (pure rules, no I/O, imports nothing outside domain).

export interface OfficeState {
  entryOpen: boolean;
}

export interface CounterState {
  active: boolean;
  hasActiveTicket: boolean;
}

export class EntryClosedError extends Error {
  readonly code = 'ENTRY_CLOSED';

  constructor() {
    super('The queue is closed for new tickets');
  }
}

export class CounterInactiveError extends Error {
  readonly code = 'COUNTER_INACTIVE';

  constructor() {
    super('This counter is paused');
  }
}

export class CounterBusyError extends Error {
  readonly code = 'COUNTER_BUSY';

  constructor() {
    super('This counter already has a called or in-service ticket');
  }
}

export function isEntryOpen(office: OfficeState): boolean {
  return office.entryOpen;
}

export function assertEntryOpen(office: OfficeState): void {
  if (!isEntryOpen(office)) {
    throw new EntryClosedError();
  }
}

// A counter may call the next ticket only if it is active and is not already serving someone.
export function assertCounterCanCallNext(counter: CounterState): void {
  if (!counter.active) {
    throw new CounterInactiveError();
  }
  if (counter.hasActiveTicket) {
    throw new CounterBusyError();
  }
}
