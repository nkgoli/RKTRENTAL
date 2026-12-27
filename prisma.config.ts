import { defineConfig } from 'prisma/config';

// Prisma doesn't read .env by itself. What is set already wins over the file.
try {
  process.loadEnvFile();
} catch {
  // No .env: the address comes from the environment, or nobody needs one (`prisma generate`).
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  datasource: { url: process.env.DATABASE_URL },
});
