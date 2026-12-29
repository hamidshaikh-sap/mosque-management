import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Local services share one settings file at the root. A real server gets its settings from outside.
const local = `${root}.env`;
if (process.env.NODE_ENV === 'development' && existsSync(local)) process.loadEnvFile(local);

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: root,
  turbopack: { root },
  poweredByHeader: false,
  // This repository has its own AGENTS.md. Next must not write another one.
  agentRules: false,
  experimental: { agentUpgrade: false },
  reactStrictMode: true,
  // Hosts are checked in src/proxy.ts; this only lets the staff host load dev assets.
  allowedDevOrigins: ['staff.localhost'],
};
export default createNextIntlPlugin('./src/i18n/request.ts')(config);
