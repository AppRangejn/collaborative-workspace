import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export enum AppEnv {
  Development = 'development',
  Staging = 'staging',
  Production = 'production',
  Test = 'test',
}

export function resolveAppEnv(raw: string | undefined): AppEnv {
  const values = Object.values(AppEnv) as string[];
  return raw && values.includes(raw) ? (raw as AppEnv) : AppEnv.Development;
}

/** Repository root: <root>/backend/{src|dist}/config -> <root>. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * One `.env` per profile, kept in the repository root and shared with
 * docker-compose: development -> `.env`, any other profile -> `.env.<APP_ENV>`.
 * Variables already present in the process environment (e.g. set by
 * docker-compose) take precedence over the file.
 */
export function envFilePath(env: AppEnv): string {
  const file = env === AppEnv.Development ? '.env' : `.env.${env}`;
  return resolve(REPO_ROOT, file);
}
