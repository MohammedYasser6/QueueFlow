// PostgreSQL implementation of OfficeRepository (the single office_settings row).
// Layer: adapters (PostgreSQL).
import type pg from 'pg';
import type { OfficeRepository } from '../../domain/ports';
import type { OfficeState } from '../../domain/queuePolicies';

export class PostgresOfficeRepository implements OfficeRepository {
  constructor(private readonly pool: pg.Pool) {}

  async getOfficeSettings(): Promise<OfficeState> {
    const result = await this.pool.query(
      `SELECT entry_open
         FROM office_settings
        WHERE id = 1`,
    );
    return { entryOpen: result.rows[0].entry_open };
  }

  async setEntryOpen(entryOpen: boolean): Promise<OfficeState> {
    const result = await this.pool.query(
      `UPDATE office_settings
          SET entry_open = $1
        WHERE id = 1
        RETURNING entry_open`,
      [entryOpen],
    );
    return { entryOpen: result.rows[0].entry_open };
  }
}
