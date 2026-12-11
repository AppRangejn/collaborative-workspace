import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ClsModule } from 'nestjs-cls';
import { LoggerModule as PinoLoggerModule } from 'nestjs-pino';
import { resolveCorrelationId } from '../../common/utils/correlation-id.util.js';
import { appConfig } from '../../config/index.js';

/**
 * Structured JSON logs (pino) + request-scoped context (CLS).
 * Both share the same correlation id, which is also propagated to queue jobs.
 */
@Module({
  imports: [
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        generateId: true,
        idGenerator: (req) => resolveCorrelationId(req),
      },
    }),
    PinoLoggerModule.forRootAsync({
      inject: [appConfig.KEY],
      useFactory: (config: ConfigType<typeof appConfig>) => ({
        pinoHttp: {
          level: config.logLevel,
          genReqId: (req, res) => resolveCorrelationId(req, res),
          customAttributeKeys: { reqId: 'correlationId' },
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'res.headers["set-cookie"]',
            ],
            remove: true,
          },
          autoLogging: {
            ignore: (req) => req.url === '/metrics' || req.url === '/health',
          },
          transport: config.prettyLogs
            ? { target: 'pino-pretty', options: { singleLine: true } }
            : undefined,
        },
      }),
    }),
  ],
})
export class LoggerModule {}
