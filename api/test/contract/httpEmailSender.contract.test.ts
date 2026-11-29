// Runs the EmailPort contract against HttpEmailSender, using an in-test copy of the fake-email API.
import { HttpEmailSender } from '../../src/adapters/email/httpEmailSender';
import { describeEmailPortContract } from './emailPortContract';
import { FakeEmailSimulator } from './fakeEmailSimulator';

const simulator = new FakeEmailSimulator();

describeEmailPortContract('HttpEmailSender (fake-email)', simulator, () => new HttpEmailSender(simulator.url, 300));
