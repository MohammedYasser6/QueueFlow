// AuthService: login, session lookup and logout (FR-01).
// Layer: application. Uses only domain ports; knows nothing about HTTP, cookies or SQL.
import { randomBytes } from 'node:crypto';
import type { PasswordChecker, SessionRepository, User, UserRepository } from '../domain/ports';
import { InvalidCredentialsError } from './applicationErrors';

const SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000; // one working day

export interface LoginResult {
  sessionId: string;
  user: User;
  expiresAt: Date;
}

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly passwords: PasswordChecker,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async login(username: string, password: string): Promise<LoginResult> {
    const user = await this.users.findUserByUsername(username);
    // Same error for "no such user" and "wrong password", so usernames cannot be discovered.
    if (!user || !(await this.passwords.matches(password, user.passwordHash))) {
      throw new InvalidCredentialsError();
    }

    // [QA-03] Why: 256-bit random id; it is the only thing the browser holds (ADR-005).
    const sessionId = randomBytes(32).toString('hex');
    const expiresAt = new Date(this.now().getTime() + SESSION_LIFETIME_MS);
    await this.sessions.createSession(sessionId, user.id, expiresAt);

    const { passwordHash: _hidden, ...publicUser } = user;
    return { sessionId, user: publicUser, expiresAt };
  }

  // [QA-03] Why: the role is read from the database on every request, so a role change or
  // a deleted session takes effect immediately.
  async getUserForSession(sessionId: string | undefined): Promise<User | null> {
    if (!sessionId) {
      return null;
    }
    return this.sessions.findUserBySessionId(sessionId, this.now());
  }

  async logout(sessionId: string | undefined): Promise<void> {
    if (sessionId) {
      await this.sessions.deleteSession(sessionId);
    }
  }
}
