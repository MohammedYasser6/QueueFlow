// bcrypt implementation of PasswordChecker. Passwords are stored only as bcrypt hashes.
// Layer: adapters (security).
import bcrypt from 'bcryptjs';
import type { PasswordChecker } from '../../domain/ports';

export class BcryptPasswordChecker implements PasswordChecker {
  async matches(plainPassword: string, passwordHash: string): Promise<boolean> {
    return bcrypt.compare(plainPassword, passwordHash);
  }
}
