import { registerAs } from '@nestjs/config';
import { DEFAULT_DATABASE_POOL_SIZE } from '../constants/app.constants.js';

export function databasePoolSize(): number {
  const value = Number(process.env.DATABASE_POOL_SIZE);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_DATABASE_POOL_SIZE;
}

export const databaseConfig = registerAs('database', () => ({
  url: process.env.DATABASE_URL as string,
  poolSize: databasePoolSize(),
}));
