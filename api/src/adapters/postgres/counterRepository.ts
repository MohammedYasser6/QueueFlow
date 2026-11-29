// PostgreSQL implementation of CounterRepository.
// Layer: adapters (PostgreSQL).
import type pg from 'pg';
import type { Counter, CounterRepository } from '../../domain/ports';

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
}
