import { defineConfig } from 'vitest/config';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

const { DATABASE_URL } = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    environment: 'node',
    // Like a demo, whatever this computer's own .env says. A test of the real thing says so.
    env: {
      ROCKETRENTAL_SANDBOX: 'true',
      ...(DATABASE_URL && !process.env.DATABASE_URL && { DATABASE_URL }),
    },
    // A test that takes a second here can take ten on a small machine that is busy.
    testTimeout: 20_000,
    hookTimeout: 20_000,
    include: ['tests/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}', 'scripts/demo-seed/**/*.test.ts'],
  },
});
