import { Controller, Get, Inject, Optional, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import {
  HealthCheck,
  HealthCheckResult,
  HealthCheckService,
  HealthIndicatorService,
} from '@nestjs/terminus';
import { Redis } from 'ioredis';
import { Public } from '../../common/decorators/public.decorator.js';
import { REDIS_CLIENT } from '../../constants/index.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';

@ApiTags('health')
@Public()
@SkipThrottle()
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicator: HealthIndicatorService,
    private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    /** Present only in the API process. */
    @Optional() private readonly storage?: StorageService,
  ) {}

  @Get()
  @HealthCheck()
  check(): Promise<HealthCheckResult> {
    const storage = this.storage;
    return this.health.check([
      () => this.ping('database', () => this.prisma.$queryRaw`SELECT 1`),
      () => this.ping('redis', () => this.redis.ping()),
      ...(storage ? [() => this.ping('storage', () => storage.ping())] : []),
    ]);
  }

  private async ping(key: string, probe: () => Promise<unknown>) {
    const indicator = this.indicator.check(key);
    try {
      await probe();
      return indicator.up();
    } catch (error) {
      return indicator.down({
        message: error instanceof Error ? error.message : 'unreachable',
      });
    }
  }
}
