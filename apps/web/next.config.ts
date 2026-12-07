import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  transpilePackages: ['@fc/db', '@fc/league', '@fc/rules', '@fc/projections', '@fc/scoring'],
  serverExternalPackages: ['pg'],
};

export default config;
