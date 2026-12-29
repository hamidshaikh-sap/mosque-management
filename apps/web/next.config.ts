import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const root = fileURLToPath(new URL('../../', import.meta.url));
const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: root,
  turbopack: { root },
  poweredByHeader: false,
  reactStrictMode: true,
  // Hosts are checked in src/proxy.ts; this only lets the staff host load dev assets.
  allowedDevOrigins: ['staff.localhost'],
};
export default createNextIntlPlugin('./src/i18n/request.ts')(config);
