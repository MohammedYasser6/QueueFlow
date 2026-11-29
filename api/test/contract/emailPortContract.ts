// Reusable contract tests for any EmailPort adapter (QA-06).
// Every provider adapter must pass the same checks. A new adapter's test file supplies:
//   - makeSender(): the adapter under test, pointed at a simulated provider
//   - provider: a small simulator of that provider's API that can be told how to answer
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { EmailPort } from '../../src/domain/ports';

export type ProviderMode = 'accept' | 'unavailable' | 'rate-limited' | 'bad-request' | 'hang';

export interface ProviderSimulator {
  start(): Promise<void>;
  stop(): Promise<void>;
  setMode(mode: ProviderMode): void;
  // Recipients of the emails the simulator accepted, in order.
  acceptedRecipients(): string[];
  reset(): void;
}

const ALERT = { to: 'student1@queueflow.test', ticketNumber: 7, counterName: 'Counter 1', idempotencyKey: 'ticket-7:1' };

export function describeEmailPortContract(
  adapterName: string,
  provider: ProviderSimulator,
  makeSender: () => EmailPort,
): void {
  describe(`EmailPort contract: ${adapterName}`, () => {
    beforeAll(() => provider.start());
    afterAll(() => provider.stop());
    beforeEach(() => provider.reset());

    it('returns ACCEPTED and delivers the email when the provider accepts it', async () => {
      provider.setMode('accept');
      const result = await makeSender().send(ALERT);
      expect(result.outcome).toBe('ACCEPTED');
      expect(provider.acceptedRecipients()).toEqual([ALERT.to]);
    });

    it('returns RETRYABLE_FAILURE when the provider is unavailable (5xx)', async () => {
      provider.setMode('unavailable');
      expect((await makeSender().send(ALERT)).outcome).toBe('RETRYABLE_FAILURE');
    });

    it('returns RETRYABLE_FAILURE when the provider rate-limits (429)', async () => {
      provider.setMode('rate-limited');
      expect((await makeSender().send(ALERT)).outcome).toBe('RETRYABLE_FAILURE');
    });

    it('returns PERMANENT_FAILURE when the provider rejects the request (4xx)', async () => {
      provider.setMode('bad-request');
      expect((await makeSender().send(ALERT)).outcome).toBe('PERMANENT_FAILURE');
    });

    it('returns RETRYABLE_FAILURE instead of hanging when the provider does not answer', async () => {
      provider.setMode('hang');
      expect((await makeSender().send(ALERT)).outcome).toBe('RETRYABLE_FAILURE');
    });

    it('returns RETRYABLE_FAILURE (never throws) when the provider cannot be reached', async () => {
      await provider.stop();
      try {
        expect((await makeSender().send(ALERT)).outcome).toBe('RETRYABLE_FAILURE');
      } finally {
        await provider.start();
      }
    });
  });
}
