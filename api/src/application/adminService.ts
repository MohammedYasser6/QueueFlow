// AdminService: the manager's use cases - open or close entry, pause or activate counters (FR-09),
// grant or revoke employee access and assign employees to counters (FR-11).
// Layer: application. Uses only domain ports; knows nothing about HTTP or SQL.
import type {
  Counter,
  CounterRepository,
  OfficeRepository,
  Role,
  TicketRepository,
  User,
  UserRepository,
} from '../domain/ports';
import {
  CounterNotFoundError,
  InvalidAssignmentError,
  InvalidRoleChangeError,
  NotAllowedError,
  UserNotFoundError,
} from './applicationErrors';

// A manager can only move accounts between STUDENT and EMPLOYEE; nobody can create a manager.
const ASSIGNABLE_ROLES: Role[] = ['STUDENT', 'EMPLOYEE'];

// What the manager page shows. No passwords, no email addresses.
export interface OfficeOverview {
  entryOpen: boolean;
  waitingCount: number;
  counters: Array<Counter & { currentTicketNumber: number | null }>;
  users: Array<{ id: number; username: string; role: Role }>;
}

// [QA-03] Why: second line of defence. The routes already allow managers only.
function assertManager(actingUser: User): void {
  if (actingUser.role !== 'MANAGER') {
    throw new NotAllowedError();
  }
}

export class AdminService {
  constructor(
    private readonly users: UserRepository,
    private readonly office: OfficeRepository,
    private readonly counters: CounterRepository,
    private readonly tickets: TicketRepository,
  ) {}

  async getOfficeOverview(actingUser: User): Promise<OfficeOverview> {
    assertManager(actingUser);
    const { entryOpen } = await this.office.getOfficeSettings();
    const waitingCount = await this.tickets.countWaitingTickets();
    const users = await this.users.listUsers();

    const counters = [];
    for (const counter of await this.counters.listCounters()) {
      const ticket = await this.tickets.findActiveTicketForCounter(counter.id);
      counters.push({ ...counter, currentTicketNumber: ticket ? ticket.ticketNumber : null });
    }
    return {
      entryOpen,
      waitingCount,
      counters,
      users: users.map((user) => ({ id: user.id, username: user.username, role: user.role })),
    };
  }

  // FR-09: closing entry only stops NEW tickets. Students already in the queue keep their place,
  // because joinQueue checks this setting and nothing here touches the tickets.
  async setEntryOpen(actingUser: User, entryOpen: boolean): Promise<boolean> {
    assertManager(actingUser);
    const office = await this.office.setEntryOpen(entryOpen);
    return office.entryOpen;
  }

  // FR-09: a paused counter cannot call the next ticket, but can still finish the current one.
  async setCounterActive(actingUser: User, counterId: number, active: boolean): Promise<Counter> {
    assertManager(actingUser);
    const counter = await this.counters.setCounterActive(counterId, active);
    if (!counter) {
      throw new CounterNotFoundError();
    }
    return counter;
  }

  // FR-11: employeeId null means "nobody works at this counter".
  async assignEmployee(actingUser: User, counterId: number, employeeId: number | null): Promise<Counter> {
    assertManager(actingUser);
    const counter = await this.counters.findCounterById(counterId);
    if (!counter) {
      throw new CounterNotFoundError();
    }
    if (employeeId === null) {
      await this.assertNoTicketAtCounter(counterId);
    } else {
      await this.assertFreeEmployee(employeeId, counterId);
    }

    const updated = await this.counters.assignEmployee(counterId, employeeId);
    if (!updated) {
      throw new InvalidAssignmentError('This employee already works at another counter');
    }
    return updated;
  }

  async changeUserRole(actingUser: User, targetUserId: number, newRole: string): Promise<User> {
    assertManager(actingUser);
    if (!ASSIGNABLE_ROLES.includes(newRole as Role)) {
      throw new InvalidRoleChangeError('Role must be STUDENT or EMPLOYEE');
    }
    const target = await this.users.findUserById(targetUserId);
    if (!target) {
      throw new UserNotFoundError();
    }
    if (target.role === 'MANAGER') {
      throw new InvalidRoleChangeError("A manager's role cannot be changed");
    }
    // Otherwise a counter would belong to a student and nobody could call from it.
    const counter = await this.counters.findCounterForEmployee(targetUserId);
    if (counter && newRole !== 'EMPLOYEE') {
      throw new InvalidRoleChangeError(`Remove ${target.username} from ${counter.name} first`);
    }
    return this.users.updateUserRole(targetUserId, newRole as Role);
  }

  // A called student must not be left at a counter where nobody can serve them.
  private async assertNoTicketAtCounter(counterId: number): Promise<void> {
    if (await this.tickets.findActiveTicketForCounter(counterId)) {
      throw new InvalidAssignmentError('This counter is serving a ticket; finish it first');
    }
  }

  private async assertFreeEmployee(employeeId: number, counterId: number): Promise<void> {
    const user = await this.users.findUserById(employeeId);
    if (!user) {
      throw new UserNotFoundError();
    }
    if (user.role !== 'EMPLOYEE') {
      throw new InvalidAssignmentError('Only an employee can work at a counter');
    }
    const otherCounter = await this.counters.findCounterForEmployee(employeeId);
    if (otherCounter && otherCounter.id !== counterId) {
      throw new InvalidAssignmentError(`${user.username} already works at ${otherCounter.name}`);
    }
  }
}
