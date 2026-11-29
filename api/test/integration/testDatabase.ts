// Connection settings for the integration test database (db container, port 5433 on localhost).
const BASE = process.env.TEST_DATABASE_BASE_URL ?? 'postgres://queueflow:queueflow_demo@127.0.0.1:5433';

export const TEST_DATABASE_NAME = 'queueflow_test';
export const ADMIN_DATABASE_URL = `${BASE}/queueflow`;
export const TEST_DATABASE_URL = `${BASE}/${TEST_DATABASE_NAME}`;
