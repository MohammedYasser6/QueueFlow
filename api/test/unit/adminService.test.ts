// Unit tests for AdminService (FR-09 entry and counters, FR-11 staff) with in-memory ports.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CounterNotFoundError,
  InvalidAssignmentError,
  InvalidRoleChangeError,
  NotAllowedError,
  UserNotFoundError,
} from '../../src/application/applicationErrors';
import { AdminService } from '../../src/application/adminService';
import type { User, UserWithPasswordHash } from '../../src/domain/ports';
import {
  InMemoryCounterRepository,
  InMemoryOfficeRepository,
  InMemoryTicketRepository,
  InMemoryUserRepository,
} from './inMemoryPorts';

const MANAGER: User = { id: 8, username: 'manager', email: 'm@test', role: 'MANAGER' };
const EMPLOYEE: User = { id: 6, username: 'employee1', email: 'e1@test', role: 'EMPLOYEE' };

let users: UserWithPasswordHash[];
let office: InMemoryOfficeRepository;
let counters: InMemoryCounterRepository;
let tickets: InMemoryTicketRepository;
let admin: AdminService;

beforeEach(() => {
  users = [
    { id: 1, username: 'student1', email: 's1@test', role: 'STUDENT', passwordHash: 'x' },
    { ...EMPLOYEE, passwordHash: 'x' },
    { id: 7, username: 'employee2', email: 'e2@test', role: 'EMPLOYEE', passwordHash: 'x' },
    { ...MANAGER, passwordHash: 'x' },
  ];
  office = new InMemoryOfficeRepository();
  counters = new InMemoryCounterRepository([
    { id: 1, name: 'Counter 1', active: true, employeeId: EMPLOYEE.id },
    { id: 2, name: 'Counter 2', active: true, employeeId: null },
  ]);
  tickets = new InMemoryTicketRepository();
  admin = new AdminService(new InMemoryUserRepository(users), office, counters, tickets);
});

describe('AdminService.changeUserRole', () => {
  it('lets the manager grant and revoke employee access', async () => {
    expect((await admin.changeUserRole(MANAGER, 1, 'EMPLOYEE')).role).toBe('EMPLOYEE');
    expect((await admin.changeUserRole(MANAGER, 1, 'STUDENT')).role).toBe('STUDENT');
  });

  it('refuses anyone who is not a manager, and changes nothing', async () => {
    await expect(admin.changeUserRole(EMPLOYEE, 1, 'EMPLOYEE')).rejects.toThrow(NotAllowedError);
    expect(users[0].role).toBe('STUDENT');
  });

  it('never creates a manager and never changes a manager', async () => {
    await expect(admin.changeUserRole(MANAGER, 1, 'MANAGER')).rejects.toThrow(InvalidRoleChangeError);
    await expect(admin.changeUserRole(MANAGER, 8, 'STUDENT')).rejects.toThrow(InvalidRoleChangeError);
  });

  it('answers not found for an unknown user', async () => {
    await expect(admin.changeUserRole(MANAGER, 999, 'EMPLOYEE')).rejects.toThrow(UserNotFoundError);
  });

  it('refuses to demote an employee who still works at a counter', async () => {
    await expect(admin.changeUserRole(MANAGER, 6, 'STUDENT')).rejects.toThrow('Remove employee1 from Counter 1 first');
  });
});

describe('AdminService entry and counters (FR-09)', () => {
  it('closes and opens entry, and closing keeps the tickets already waiting', async () => {
    await tickets.insertWaitingTicket(1);
    expect(await admin.setEntryOpen(MANAGER, false)).toBe(false);
    expect(await tickets.countWaitingTickets()).toBe(1);
    expect(await admin.setEntryOpen(MANAGER, true)).toBe(true);
  });

  it('pauses and activates a counter; an unknown counter is not found', async () => {
    expect((await admin.setCounterActive(MANAGER, 1, false)).active).toBe(false);
    expect((await admin.setCounterActive(MANAGER, 1, true)).active).toBe(true);
    await expect(admin.setCounterActive(MANAGER, 99, false)).rejects.toThrow(CounterNotFoundError);
  });

  it('refuses every action for anyone who is not a manager', async () => {
    await expect(admin.getOfficeOverview(EMPLOYEE)).rejects.toThrow(NotAllowedError);
    await expect(admin.setEntryOpen(EMPLOYEE, false)).rejects.toThrow(NotAllowedError);
    await expect(admin.setCounterActive(EMPLOYEE, 1, false)).rejects.toThrow(NotAllowedError);
    await expect(admin.assignEmployee(EMPLOYEE, 2, 6)).rejects.toThrow(NotAllowedError);
    expect(office.state.entryOpen).toBe(true);
    expect(counters.counters[0].active).toBe(true);
  });
});

describe('AdminService.assignEmployee (FR-11)', () => {
  it('assigns a free employee and removes them again', async () => {
    expect((await admin.assignEmployee(MANAGER, 2, 7)).employeeId).toBe(7);
    expect((await admin.assignEmployee(MANAGER, 2, null)).employeeId).toBeNull();
  });

  it('refuses a student, and an employee who works at another counter', async () => {
    await expect(admin.assignEmployee(MANAGER, 2, 1)).rejects.toThrow(InvalidAssignmentError);
    await expect(admin.assignEmployee(MANAGER, 2, 6)).rejects.toThrow('employee1 already works at Counter 1');
  });

  it('never leaves a called student at a counter without an employee', async () => {
    await tickets.insertWaitingTicket(1);
    await tickets.callNextWaitingTicket(1);
    await expect(admin.assignEmployee(MANAGER, 1, null)).rejects.toThrow(InvalidAssignmentError);
    expect((await admin.assignEmployee(MANAGER, 1, 7)).employeeId).toBe(7); // replacing is fine
  });
});
