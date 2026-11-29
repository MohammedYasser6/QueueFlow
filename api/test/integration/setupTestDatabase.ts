// Global setup for the integration tests: (re)creates the separate database queueflow_test from
// db/schema.sql and db/seed.sql, so the demo database "queueflow" is never touched.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { ADMIN_DATABASE_URL, TEST_DATABASE_NAME, TEST_DATABASE_URL } from './testDatabase';

const DB_FOLDER = path.resolve(import.meta.dirname, '../../../db');

export default async function setupTestDatabase(): Promise<void> {
  const admin = new pg.Client({ connectionString: ADMIN_DATABASE_URL });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error(
      `Cannot reach PostgreSQL at ${ADMIN_DATABASE_URL}. Start it first: docker compose up -d db\n${error}`,
    );
  }
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEST_DATABASE_NAME}`);
  await admin.end();

  const testDb = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await testDb.connect();
  await testDb.query(readFileSync(path.join(DB_FOLDER, 'schema.sql'), 'utf8'));
  await testDb.query(readFileSync(path.join(DB_FOLDER, 'seed.sql'), 'utf8'));
  await testDb.end();
}
