// PostgreSQL implementation of SessionRepository (server-side sessions, ADR-005).
// Layer: adapters (PostgreSQL).
import type pg from 'pg';
import type { SessionRepository, User } from '../../domain/ports';

export class PostgresSessionRepository implements SessionRepository {
  constructor(private readonly pool: pg.Pool) {}

  async createSession(sessionId: string, userId: number, expiresAt: Date): Promise<void> {
    await this.pool.query(
      `INSERT INTO sessions (id, user_id, expires_at)
       VALUES ($1, $2, $3)`,
      [sessionId, userId, expiresAt],
    );
  }

  // [QA-03] Why: expired sessions are rejected here, and the role comes from the users table
  // on every request (not from the cookie), so it cannot be forged.
  async findUserBySessionId(sessionId: string, now: Date): Promise<User | null> {
    const result = await this.pool.query(
      `SELECT u.id, u.username, u.email, u.role
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.id = $1
          AND s.expires_at > $2`,
      [sessionId, now],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return { id: row.id, username: row.username, email: row.email, role: row.role };
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.pool.query(`DELETE FROM sessions WHERE id = $1`, [sessionId]);
  }
}
