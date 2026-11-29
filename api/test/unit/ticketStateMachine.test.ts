// Unit tests for the ticket state machine (domain layer, no database).
import { describe, expect, it } from 'vitest';
import {
  allStatuses,
  assertTransition,
  canTransition,
  InvalidTransitionError,
  isActiveStatus,
  type TicketStatus,
} from '../../src/domain/ticketStateMachine';

// The transitions from the design document, section 5.5. Everything else must be rejected.
const LEGAL: Array<[TicketStatus, TicketStatus]> = [
  ['WAITING', 'CALLED'],
  ['WAITING', 'CANCELED'],
  ['CALLED', 'IN_SERVICE'],
  ['CALLED', 'NO_SHOW'],
  ['IN_SERVICE', 'COMPLETED'],
];

function isLegal(from: TicketStatus, to: TicketStatus): boolean {
  return LEGAL.some(([a, b]) => a === from && b === to);
}

describe('ticket state machine', () => {
  it.each(LEGAL)('allows %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(() => assertTransition(from, to)).not.toThrow();
  });

  it('rejects every other pair of statuses (all 36 combinations checked)', () => {
    let checked = 0;
    for (const from of allStatuses()) {
      for (const to of allStatuses()) {
        checked++;
        if (isLegal(from, to)) continue;
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(false);
        expect(() => assertTransition(from, to)).toThrow(InvalidTransitionError);
      }
    }
    expect(checked).toBe(36);
  });

  it('gives the error a machine-readable code', () => {
    try {
      assertTransition('COMPLETED', 'WAITING');
    } catch (error) {
      expect((error as InvalidTransitionError).code).toBe('INVALID_TRANSITION');
      expect((error as Error).message).toBe('Ticket is COMPLETED and cannot become WAITING');
    }
  });

  it('treats only WAITING, CALLED and IN_SERVICE as active', () => {
    const active = allStatuses().filter(isActiveStatus);
    expect(active).toEqual(['WAITING', 'CALLED', 'IN_SERVICE']);
  });
});
