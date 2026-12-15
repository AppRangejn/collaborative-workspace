import { registerAs } from '@nestjs/config';

export const authConfig = registerAs('auth', () => ({
  // Only the API signs tokens, so only the API gets the private key. The collab gateway and the frontend
  // verify with the public key and can never mint tokens themselves.
  privateKey: process.env.JWT_PRIVATE_KEY || null,
  publicKey: process.env.JWT_PUBLIC_KEY as string,
  accessTtlSeconds: Number(process.env.JWT_ACCESS_TTL_SECONDS),
  refreshSecret: process.env.JWT_REFRESH_SECRET as string,
  refreshTtlSeconds: Number(process.env.JWT_REFRESH_TTL_SECONDS),
}));
