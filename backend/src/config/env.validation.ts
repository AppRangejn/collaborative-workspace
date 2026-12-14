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

  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET: string;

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

  if (errors.length > 0) {
    const details = errors
      .map((e) => `${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`)
      .join('\n  ');
    throw new Error(`Invalid environment configuration:\n  ${details}`);
  }
  return validated;
}
