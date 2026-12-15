import { registerAs } from '@nestjs/config';

export const frontendConfig = registerAs('frontend', () => ({
  url: process.env.FRONTEND_URL as string,
  internalUrl: process.env.FRONTEND_INTERNAL_URL || (process.env.FRONTEND_URL as string),
  // Sent by the API to Next.js /api/revalidate only.
  revalidateSecret: process.env.FRONTEND_REVALIDATE_SECRET as string,
  // Sent by Next.js server-side code to the API (x-internal-secret) to skip per-IP throttling.
  internalApiSecret: process.env.INTERNAL_API_SECRET as string,
}));
