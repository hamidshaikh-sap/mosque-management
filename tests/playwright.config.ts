import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// Some machines supply a browser. Otherwise Playwright uses the one it installed.
const supplied = process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
const chrome = existsSync(supplied) ? { launchOptions: { executablePath: supplied } } : {};

export default defineConfig({
  testDir: './e2e',
  // Pictures for people, taken with: SHOTS=/some/folder pnpm e2e shots
  testIgnore: process.env.SHOTS ? [] : '**/shots.spec.ts',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // A test that only passes on the second try is a fault to look at, not to hide.
  retries: 0,
  workers: 2,
  timeout: 45_000,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], ...chrome, locale: 'en-GB', timezoneId: 'Europe/London' },
});
