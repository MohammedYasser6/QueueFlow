// Vitest settings for `npm test`: unit and contract tests only. They need no database or Docker.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['api/test/unit/**/*.test.ts', 'api/test/contract/**/*.test.ts'],
  },
});
