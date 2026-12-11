import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ClsModule } from 'nestjs-cls';
import { LoggerModule as PinoLoggerModule } from 'nestjs-pino';
import { resolveCorrelationId } from '../../common/utils/correlation-id.util.js';
import { appConfig } from '../../config/index.js';
import { SHARE_TOKEN_HEADER } from '../../constants/index.js';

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
              `req.headers["${SHARE_TOKEN_HEADER}"]`,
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
