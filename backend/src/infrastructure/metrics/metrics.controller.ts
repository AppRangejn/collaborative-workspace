import { Controller, Get, Header, Headers, Inject, UnauthorizedException, VERSION_NEUTRAL } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator.js';
import { safeEqual } from '../../common/utils/crypto.util.js';
import { appConfig } from '../../config/index.js';
import { MetricsService } from './metrics.service.js';

export function metricsAccessAllowed(expectedToken: string | null, authorization: string | undefined): boolean {
  if (!expectedToken) return true;
  const provided = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  return safeEqual(provided, expectedToken);
}

@ApiExcludeController()
@Public()
@SkipThrottle()
@Controller({ path: 'metrics', version: VERSION_NEUTRAL })
export class MetricsController {
  constructor(
    private readonly metricsService: MetricsService,
    @Inject(appConfig.KEY) private readonly config: ConfigType<typeof appConfig>,
  ) {}

  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  getMetrics(@Headers('authorization') authorization: string | undefined): Promise<string> {
    if (!metricsAccessAllowed(this.config.metricsToken, authorization)) {
      throw new UnauthorizedException('A metrics token is required');
    }
    return this.metricsService.metrics();
  }
}
