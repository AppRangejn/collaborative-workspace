import { config } from 'dotenv';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

const appEnv = process.env['APP_ENV'] ?? 'development';
const envFile = appEnv === 'development' ? '.env' : `.env.${appEnv}`;
config({ path: resolve(import.meta.dirname, '..', envFile), quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env['DATABASE_URL'],
  },
});
