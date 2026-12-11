import { registerAs } from '@nestjs/config';

export const authConfig = registerAs('auth', () => ({
  accessSecret: process.env.JWT_ACCESS_SECRET as string,
  accessTtlSeconds: Number(process.env.JWT_ACCESS_TTL_SECONDS),
  refreshSecret: process.env.JWT_REFRESH_SECRET as string,
  refreshTtlSeconds: Number(process.env.JWT_REFRESH_TTL_SECONDS),
}));
