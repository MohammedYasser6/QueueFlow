// PostgreSQL implementation of CounterRepository.
// Layer: adapters (PostgreSQL).
import type pg from 'pg';
import type { Counter, CounterRepository } from '../../domain/ports';

const UNIQUE_VIOLATION = '23505';

function toCounter(row: Record<string, any>): Counter {
  return { id: row.id, name: row.name, active: row.active, employeeId: row.employee_id };
}

export class PostgresCounterRepository implements CounterRepository {
  constructor(private readonly pool: pg.Pool) {}

  async findCounterById(counterId: number): Promise<Counter | null> {
    const result = await this.pool.query(
      `SELECT id, name, active, employee_id
         FROM counters
        WHERE id = $1`,
      [counterId],
    );
    return result.rows[0] ? toCounter(result.rows[0]) : null;
  }

  async findCounterForEmployee(employeeId: number): Promise<Counter | null> {
    const result = await this.pool.query(
      `SELECT id, name, active, employee_id
         FROM counters
        WHERE employee_id = $1`,
      [employeeId],
    );
    return result.rows[0] ? toCounter(result.rows[0]) : null;
  }

  async listCounters(): Promise<Counter[]> {
    const result = await this.pool.query(
      `SELECT id, name, active, employee_id
         FROM counters
        ORDER BY id`,
    );
    return result.rows.map(toCounter);
  }

  async setCounterActive(counterId: number, active: boolean): Promise<Counter | null> {
    const result = await this.pool.query(
      `UPDATE counters
          SET active = $2
        WHERE id = $1
        RETURNING id, name, active, employee_id`,
      [counterId, active],
    );
    return result.rows[0] ? toCounter(result.rows[0]) : null;
  }

  async assignEmployee(counterId: number, employeeId: number | null): Promise<Counter | null> {
    try {
      const result = await this.pool.query(
        `UPDATE counters
            SET employee_id = $2
          WHERE id = $1
          RETURNING id, name, active, employee_id`,
        [counterId, employeeId],
      );
      return result.rows[0] ? toCounter(result.rows[0]) : null;
    } catch (error) {
      // counters.employee_id is UNIQUE: one employee can never sit at two counters, even if two
      // assignments arrive at the same moment.
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
        return null;
      }
      throw error;
    }
  }
}
