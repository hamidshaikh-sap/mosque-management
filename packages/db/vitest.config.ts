import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], globalSetup: ['src/test-setup.ts'], hookTimeout: 60_000 },
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
});
