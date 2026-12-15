import { plainToInstance } from 'class-transformer';
import {
  IsBooleanString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  MinLength,
  ValidateIf,
  validateSync,
} from 'class-validator';
import { AppEnv } from './app-env.js';
import { keyPairMatches, loadPrivateKey, loadPublicKey, publicKeyFingerprint } from '../common/utils/jwt-keys.util.js';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const;

export class EnvironmentVariables {
  @IsEnum(AppEnv)
  APP_ENV: AppEnv;

  @IsInt()
  @Min(1)
  @Max(65535)
  API_PORT: number;

  @IsInt()
  @Min(1)
  @Max(65535)
  COLLAB_PORT: number;

  @IsOptional()
  @IsIn(LOG_LEVELS)
  LOG_LEVEL?: (typeof LOG_LEVELS)[number];

  @IsOptional()
  @IsBooleanString()
  LOG_PRETTY?: string;

  @IsString()
  @IsNotEmpty()
  CORS_ORIGINS: string;

  @IsOptional()
  @IsBooleanString()
  SWAGGER_ENABLED?: string;

  @IsOptional()
  @IsString()
  TRUST_PROXY?: string;

  @IsUrl({ protocols: ['postgres', 'postgresql'], require_tld: false })
  DATABASE_URL: string;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(100)
  DATABASE_POOL_SIZE?: number;

  @IsUrl({ protocols: ['redis', 'rediss'], require_tld: false })
  REDIS_URL: string;

  @IsOptional()
  @IsUrl({ protocols: ['redis', 'rediss'], require_tld: false })
  REDIS_CACHE_URL?: string;

  @IsOptional()
  @IsBooleanString()
  QUEUE_WORKERS_ENABLED?: string;

  // Ed25519 public key (base64 SPKI DER or PEM): every process verifies tokens with it.
  @IsString()
  @IsNotEmpty()
  JWT_PUBLIC_KEY: string;

  // Ed25519 private key (base64 PKCS#8 DER or PEM): only the API process signs tokens and gets it.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  JWT_PRIVATE_KEY?: string;

  @IsInt()
  @Min(60)
  JWT_ACCESS_TTL_SECONDS: number;

  @IsString()
  @MinLength(32)
  JWT_REFRESH_SECRET: string;

  @IsInt()
  @Min(60)
  JWT_REFRESH_TTL_SECONDS: number;

  @IsUrl({ require_tld: false })
  S3_ENDPOINT: string;

  @IsUrl({ require_tld: false })
  S3_PUBLIC_ENDPOINT: string;

  @IsString()
  @IsNotEmpty()
  S3_REGION: string;

  @IsString()
  @IsNotEmpty()
  S3_ACCESS_KEY: string;

  @IsString()
  @IsNotEmpty()
  S3_SECRET_KEY: string;

  @IsString()
  @IsNotEmpty()
  S3_BUCKET: string;

  @IsUrl({ require_tld: false })
  FRONTEND_URL: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  FRONTEND_INTERNAL_URL?: string;

  @IsString()
  @MinLength(16)
  FRONTEND_REVALIDATE_SECRET: string;

  // Shared by Next.js server-side calls and the API: lets internal calls skip per-IP throttling.
  @IsString()
  @MinLength(16)
  INTERNAL_API_SECRET: string;

  @IsString()
  @MinLength(16)
  BILLING_WEBHOOK_SECRET: string;

  @IsInt()
  @Min(100)
  COLLAB_PERSIST_DEBOUNCE_MS: number;

  @IsInt()
  @Min(10)
  COLLAB_COMPACTION_THRESHOLD: number;

  @IsInt()
  @Min(60_000)
  COLLAB_SNAPSHOT_INTERVAL_MS: number;

  @ValidateIf((o: EnvironmentVariables) => o.APP_ENV === AppEnv.Staging || o.APP_ENV === AppEnv.Production || Boolean(o.METRICS_TOKEN))
  @IsString()
  @MinLength(16)
  METRICS_TOKEN?: string;
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });

  const details = [
    ...errors.map((e) => `${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`),
    ...(errors.length === 0 ? invalidJwtKeys(validated) : []),
    ...insecureDeploymentSecrets(validated),
  ];
  if (details.length > 0) {
    throw new Error(`Invalid environment configuration:\n  ${details.join('\n  ')}`);
  }
  return validated;
}

/** Public half of the development key pair committed in `.env.example`; it must never be trusted outside dev/test. */
export const DEVELOPMENT_JWT_PUBLIC_KEY = 'MCowBQYDK2VwAyEAbSE5mAoYqRIBqkkytVisWMHQ6UDbdm21jP10mxcVMrs=';

export function invalidJwtKeys(env: EnvironmentVariables): string[] {
  const problems: string[] = [];
  let publicKey;
  try {
    publicKey = loadPublicKey(env.JWT_PUBLIC_KEY);
  } catch (error) {
    problems.push(`JWT_PUBLIC_KEY: ${(error as Error).message}`);
  }
  if (env.JWT_PRIVATE_KEY) {
    try {
      const privateKey = loadPrivateKey(env.JWT_PRIVATE_KEY);
      if (publicKey && !keyPairMatches(privateKey, publicKey)) {
        problems.push('JWT_PRIVATE_KEY: does not match JWT_PUBLIC_KEY');
      }
    } catch (error) {
      problems.push(`JWT_PRIVATE_KEY: ${(error as Error).message}`);
    }
  }
  if (publicKey && publicKeyFingerprint(publicKey) === DEVELOPMENT_JWT_PUBLIC_KEY && isDeployment(env)) {
    problems.push(`JWT_PUBLIC_KEY: the development key pair from .env.example must be replaced on ${env.APP_ENV}`);
  }
  return problems;
}

const isDeployment = (env: EnvironmentVariables): boolean => env.APP_ENV === AppEnv.Staging || env.APP_ENV === AppEnv.Production;

const DEPLOYMENT_SECRETS = [
  'JWT_PRIVATE_KEY',
  'JWT_REFRESH_SECRET',
  'FRONTEND_REVALIDATE_SECRET',
  'INTERNAL_API_SECRET',
  'BILLING_WEBHOOK_SECRET',
  'S3_SECRET_KEY',
  'METRICS_TOKEN',
] as const;

const DEVELOPMENT_SECRET_MARKERS = ['change-me', 'minioadmin', '<'];

export function insecureDeploymentSecrets(env: EnvironmentVariables): string[] {
  if (!isDeployment(env)) return [];
  const problems: string[] = [];
  for (const name of DEPLOYMENT_SECRETS) {
    const value = env[name]?.toLowerCase() ?? '';
    if (value.startsWith('dev-') || DEVELOPMENT_SECRET_MARKERS.some((marker) => value.includes(marker))) {
      problems.push(`${name}: the development or template value must be replaced on ${env.APP_ENV}`);
    }
  }
  // One secret per purpose: leaking the revalidation secret must not also open the throttling bypass or billing.
  const shared = ['FRONTEND_REVALIDATE_SECRET', 'INTERNAL_API_SECRET', 'BILLING_WEBHOOK_SECRET', 'JWT_REFRESH_SECRET'] as const;
  for (const [index, name] of shared.entries()) {
    for (const other of shared.slice(index + 1)) {
      if (env[name] === env[other]) problems.push(`${name}: must not be reused as ${other} on ${env.APP_ENV}`);
    }
  }
  return problems;
}
