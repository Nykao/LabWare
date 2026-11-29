import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: '@labware/core/contracts',
        replacement: path.resolve(__dirname, 'packages/core/src/contracts/index.ts'),
      },
      {
        find: '@labware/core',
        replacement: path.resolve(__dirname, 'packages/core/src/index.ts'),
      },
    ],
  },
  test: {
    include: [
      'packages/*/tests/**/*.test.ts',
      'apps/*/tests/**/*.test.ts',
    ],
    exclude: [
      ...(process.env.LIVE_GEMINI === '1' ? [] : ['**/liveGemini.test.ts']),
      '**/node_modules/**',
    ],
    environment: 'node',
    testTimeout: 30000,
  },
});
