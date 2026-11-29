// EmailPort adapter for the fake-email HTTP provider (POST /send).
// Layer: adapters (email). The only file that knows this provider's URL, request shape and status codes.
import type { EmailPort, SendResult } from '../../domain/ports';

const DEFAULT_TIMEOUT_MS = 5_000;

export class HttpEmailSender implements EmailPort {
  constructor(
    private readonly providerUrl: string,
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ) {}

  async send(alert: {
    to: string;
    ticketNumber: number;
    counterName: string;
    idempotencyKey: string;
  }): Promise<SendResult> {
    let response: Response;
    try {
      response = await fetch(`${this.providerUrl}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: alert.to,
          subject: `QueueFlow: it's your turn (ticket #${alert.ticketNumber})`,
          text: `Ticket #${alert.ticketNumber}: please go to ${alert.counterName} now.`,
          idempotencyKey: alert.idempotencyKey,
        }),
        // [QA-04] Why: a hanging provider must not block the worker forever.
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      return { outcome: 'RETRYABLE_FAILURE', reason: `network error or timeout: ${(error as Error).name}` };
    }
    return toSendResult(response);
  }
}

// Provider status codes -> the three outcomes of the port (design section 6.4).
async function toSendResult(response: Response): Promise<SendResult> {
  if (response.ok) {
    const body = (await response.json().catch(() => ({}))) as { id?: string };
    return { outcome: 'ACCEPTED', providerRef: body.id };
  }
  if (response.status === 429 || response.status >= 500) {
    return { outcome: 'RETRYABLE_FAILURE', reason: `provider answered ${response.status}` };
  }
  return { outcome: 'PERMANENT_FAILURE', reason: `provider answered ${response.status}` };
}
