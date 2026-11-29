// PostgreSQL implementation of UserRepository.
// Layer: adapters (PostgreSQL).
import type pg from 'pg';
import type { UserRepository, UserWithPasswordHash } from '../../domain/ports';

export class PostgresUserRepository implements UserRepository {
  constructor(private readonly pool: pg.Pool) {}

  async findUserByUsername(username: string): Promise<UserWithPasswordHash | null> {
    const result = await this.pool.query(
      `SELECT id, username, email, role, password_hash
         FROM users
        WHERE username = $1`,
      [username],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      username: row.username,
      email: row.email,
      role: row.role,
      passwordHash: row.password_hash,
    };
  }
}
