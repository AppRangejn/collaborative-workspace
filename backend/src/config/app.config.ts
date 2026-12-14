import { registerAs } from '@nestjs/config';
import { AppEnv, resolveAppEnv } from './app-env.js';

interface Profile {
  logLevel: string;
  prettyLogs: boolean;
  swaggerEnabled: boolean;
}

const PROFILES: Record<AppEnv, Profile> = {
  [AppEnv.Development]: { logLevel: 'debug', prettyLogs: true, swaggerEnabled: true },
  [AppEnv.Test]: { logLevel: 'warn', prettyLogs: false, swaggerEnabled: false },
  [AppEnv.Staging]: { logLevel: 'info', prettyLogs: false, swaggerEnabled: false },
  [AppEnv.Production]: { logLevel: 'info', prettyLogs: false, swaggerEnabled: false },
};

const parseBoolean = (value: string | undefined): boolean | undefined =>
  value === undefined ? undefined : value === 'true';

const parseTrustProxy = (value: string | undefined): boolean | number | string => {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === 'false') return false;
  if (trimmed === 'true') return true;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
};

export const appConfig = registerAs('app', () => {
  const env = resolveAppEnv(process.env.APP_ENV);
  const profile = PROFILES[env];

  return {
    env,
    apiPort: Number(process.env.API_PORT),
    collabPort: Number(process.env.COLLAB_PORT),
    corsOrigins: (process.env.CORS_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    logLevel: process.env.LOG_LEVEL ?? profile.logLevel,
    prettyLogs: parseBoolean(process.env.LOG_PRETTY) ?? profile.prettyLogs,
    swaggerEnabled: parseBoolean(process.env.SWAGGER_ENABLED) ?? profile.swaggerEnabled,
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
    metricsToken: process.env.METRICS_TOKEN || null,
    queueWorkersEnabled: parseBoolean(process.env.QUEUE_WORKERS_ENABLED) ?? true,
  };
});
