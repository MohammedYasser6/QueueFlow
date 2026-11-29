// Unit tests for the queue policies (domain layer, no database).
import { describe, expect, it } from 'vitest';
import {
  assertCounterCanCallNext,
  assertEntryOpen,
  CounterBusyError,
  CounterInactiveError,
  EntryClosedError,
} from '../../src/domain/queuePolicies';

describe('queue policies', () => {
  it('lets students join only while entry is open', () => {
    expect(() => assertEntryOpen({ entryOpen: true })).not.toThrow();
    expect(() => assertEntryOpen({ entryOpen: false })).toThrow(EntryClosedError);
  });

  it('lets an active, free counter call next', () => {
    expect(() => assertCounterCanCallNext({ active: true, hasActiveTicket: false })).not.toThrow();
  });

  it('rejects call-next on a paused counter', () => {
    expect(() => assertCounterCanCallNext({ active: false, hasActiveTicket: false })).toThrow(
      CounterInactiveError,
    );
  });

  it('rejects call-next on a counter that is already serving a ticket', () => {
    expect(() => assertCounterCanCallNext({ active: true, hasActiveTicket: true })).toThrow(
      CounterBusyError,
    );
  });
});
