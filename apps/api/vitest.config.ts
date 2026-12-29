import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const conditions = ['source'];
export default defineConfig({
  // Nest needs decorator metadata, which only the SWC transform emits here.
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
        target: 'es2024',
      },
    }),
  ],
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['@mosque/db/test-setup'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
