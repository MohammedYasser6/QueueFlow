// PostgreSQL implementation of UserRepository.
// Layer: adapters (PostgreSQL).
import type pg from 'pg';
import type { Role, User, UserRepository, UserWithPasswordHash } from '../../domain/ports';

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

  async findUserById(userId: number): Promise<User | null> {
    const result = await this.pool.query(
      `SELECT id, username, email, role
         FROM users
        WHERE id = $1`,
      [userId],
    );
    const row = result.rows[0];
    return row ? { id: row.id, username: row.username, email: row.email, role: row.role } : null;
  }

  async listUsers(): Promise<User[]> {
    const result = await this.pool.query(
      `SELECT id, username, email, role
         FROM users
        ORDER BY id`,
    );
    return result.rows.map((row) => ({ id: row.id, username: row.username, email: row.email, role: row.role }));
  }

  async updateUserRole(userId: number, role: Role): Promise<User> {
    const result = await this.pool.query(
      `UPDATE users
          SET role = $2
        WHERE id = $1
        RETURNING id, username, email, role`,
      [userId, role],
    );
    const row = result.rows[0];
    return { id: row.id, username: row.username, email: row.email, role: row.role };
  }
}
