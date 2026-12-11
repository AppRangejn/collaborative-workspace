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

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export function envFilePath(env: AppEnv): string {
  const file = env === AppEnv.Development ? '.env' : `.env.${env}`;
  return resolve(REPO_ROOT, file);
}
