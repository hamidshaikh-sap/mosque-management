import { defineConfig } from 'vitest/config';

const conditions = ['source'];
export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['@mosque/db/test-setup'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
