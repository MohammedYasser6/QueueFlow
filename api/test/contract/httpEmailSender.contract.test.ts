// Runs the EmailPort contract against HttpEmailSender, using a small in-test copy of the
// fake-email API (POST /send -> 202 {id}). No Docker needed.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { HttpEmailSender } from '../../src/adapters/email/httpEmailSender';
import { describeEmailPortContract, type ProviderMode, type ProviderSimulator } from './emailPortContract';

const STATUS_BY_MODE: Record<Exclude<ProviderMode, 'accept' | 'hang'>, number> = {
  unavailable: 503,
  'rate-limited': 429,
  'bad-request': 400,
};

class FakeEmailSimulator implements ProviderSimulator {
  private server: http.Server | null = null;
  private mode: ProviderMode = 'accept';
  private recipients: string[] = [];
  port = 0;

  async start() {
    this.server = http.createServer((request, response) => this.handle(request, response));
    // Reuse the same port after a stop/start so the sender's URL stays valid.
    await new Promise<void>((resolve) => this.server!.listen(this.port, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  async stop() {
    if (this.server) {
      this.server.closeAllConnections();
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
  }

  setMode(mode: ProviderMode) {
    this.mode = mode;
  }

  acceptedRecipients() {
    return this.recipients;
  }

  reset() {
    this.mode = 'accept';
    this.recipients = [];
  }

  private handle(request: http.IncomingMessage, response: http.ServerResponse) {
    let raw = '';
    request.on('data', (chunk) => (raw += chunk));
    request.on('end', () => {
      if (this.mode === 'hang') {
        return; // never answer
      }
      if (this.mode !== 'accept') {
        response.writeHead(STATUS_BY_MODE[this.mode]).end('{}');
        return;
      }
      this.recipients.push(JSON.parse(raw).to);
      response.writeHead(202, { 'Content-Type': 'application/json' }).end('{"id":"fake-1"}');
    });
  }
}

const simulator = new FakeEmailSimulator();

describeEmailPortContract(
  'HttpEmailSender (fake-email)',
  simulator,
  () => new HttpEmailSender(`http://127.0.0.1:${simulator.port}`, 300),
);
