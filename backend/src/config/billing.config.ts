import { registerAs } from '@nestjs/config';

export const billingConfig = registerAs('billing', () => ({
  webhookSecret: process.env.BILLING_WEBHOOK_SECRET as string,
}));
