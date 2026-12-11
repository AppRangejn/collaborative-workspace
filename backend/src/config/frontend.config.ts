import { registerAs } from '@nestjs/config';

export const frontendConfig = registerAs('frontend', () => ({
  url: process.env.FRONTEND_URL as string,
  internalUrl: process.env.FRONTEND_INTERNAL_URL || (process.env.FRONTEND_URL as string),
  revalidateSecret: process.env.FRONTEND_REVALIDATE_SECRET as string,
}));
