// Unit tests for AdminService (role change, FR-11 minimal) with an in-memory user repository.
import { beforeEach, describe, expect, it } from 'vitest';
import { InvalidRoleChangeError, NotAllowedError, UserNotFoundError } from '../../src/application/applicationErrors';
import { AdminService } from '../../src/application/adminService';
import type { User, UserWithPasswordHash } from '../../src/domain/ports';
import { InMemoryUserRepository } from './inMemoryPorts';

const MANAGER: User = { id: 8, username: 'manager', email: 'm@test', role: 'MANAGER' };
const EMPLOYEE: User = { id: 6, username: 'employee1', email: 'e1@test', role: 'EMPLOYEE' };

let users: UserWithPasswordHash[];
let admin: AdminService;

beforeEach(() => {
  users = [
    { id: 1, username: 'student1', email: 's1@test', role: 'STUDENT', passwordHash: 'x' },
    { ...EMPLOYEE, passwordHash: 'x' },
    { ...MANAGER, passwordHash: 'x' },
  ];
  admin = new AdminService(new InMemoryUserRepository(users));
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
});
