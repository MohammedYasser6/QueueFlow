// Unit tests for AuthService with in-memory ports (no database).
import { beforeEach, describe, expect, it } from 'vitest';
import { InvalidCredentialsError } from '../../src/application/applicationErrors';
import { AuthService } from '../../src/application/authService';
import type { UserWithPasswordHash } from '../../src/domain/ports';
import { InMemorySessionRepository, InMemoryUserRepository, PlainPasswordChecker } from './inMemoryPorts';

const USERS: UserWithPasswordHash[] = [
  { id: 1, username: 'student1', email: 's1@test', role: 'STUDENT', passwordHash: 'hashed:student123' },
];

let clock: Date;
let sessions: InMemorySessionRepository;
let auth: AuthService;

beforeEach(() => {
  clock = new Date('2026-12-01T09:00:00Z');
  sessions = new InMemorySessionRepository(USERS);
  auth = new AuthService(new InMemoryUserRepository(USERS), sessions, new PlainPasswordChecker(), () => clock);
});

describe('AuthService (FR-01)', () => {
  it('logs in with the right password and returns the user without the password hash', async () => {
    const result = await auth.login('student1', 'student123');
    expect(result.user).toEqual({ id: 1, username: 'student1', email: 's1@test', role: 'STUDENT' });
    expect(result.sessionId).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives the same error for a wrong password and an unknown user', async () => {
    await expect(auth.login('student1', 'wrong')).rejects.toThrow(InvalidCredentialsError);
    await expect(auth.login('nobody', 'student123')).rejects.toThrow(InvalidCredentialsError);
  });

  it('finds the user for a valid session', async () => {
    const { sessionId } = await auth.login('student1', 'student123');
    expect((await auth.getUserForSession(sessionId))?.username).toBe('student1');
  });

  it('rejects a missing, unknown or expired session', async () => {
    const { sessionId } = await auth.login('student1', 'student123');
    expect(await auth.getUserForSession(undefined)).toBeNull();
    expect(await auth.getUserForSession('not-a-session')).toBeNull();

    clock = new Date('2026-12-01T17:00:01Z'); // 8 hours and 1 second later
    expect(await auth.getUserForSession(sessionId)).toBeNull();
  });

  it('logout removes the session', async () => {
    const { sessionId } = await auth.login('student1', 'student123');
    await auth.logout(sessionId);
    expect(await auth.getUserForSession(sessionId)).toBeNull();
  });
});
