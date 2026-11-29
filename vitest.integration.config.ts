// Vitest settings for the integration tests (real PostgreSQL in the db container).
// Run with: docker compose up -d db   then   npm run test:integration
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['api/test/integration/**/*.integration.test.ts'],
    globalSetup: ['api/test/integration/setupTestDatabase.ts'],
    // The test files share one database, so they run one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
