import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/*.ts',
  out: './migrations',
  schemaFilter: [
    'registry',
    'identity',
    'worship',
    'content',
    'participation',
    'facilities',
    'education',
    'care',
    'finance',
    'ops',
    'pub',
  ],
});
