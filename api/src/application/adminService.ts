// AdminService: the manager's staff management - grant or revoke employee access (FR-11, minimal).
// Layer: application. Added for the prototype because QA-03 tests "role change by a non-manager".
import type { Role, User, UserRepository } from '../domain/ports';
import { InvalidRoleChangeError, NotAllowedError, UserNotFoundError } from './applicationErrors';

// A manager can only move accounts between STUDENT and EMPLOYEE; nobody can create a manager.
const ASSIGNABLE_ROLES: Role[] = ['STUDENT', 'EMPLOYEE'];

export class AdminService {
  constructor(private readonly users: UserRepository) {}

  async changeUserRole(actingUser: User, targetUserId: number, newRole: string): Promise<User> {
    if (actingUser.role !== 'MANAGER') {
      throw new NotAllowedError();
    }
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
    return this.users.updateUserRole(targetUserId, newRole as Role);
  }
}
