import { RequestMethod, VersioningType } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { appConfig } from '../config/index.js';
import { AccessTokenService } from '../modules/auth/tokens/access-token.service.js';
import {
  API_DEFAULT_VERSION,
  API_PREFIX,
  CORRELATION_ID_HEADER,
  SHARE_TOKEN_HEADER,
  SWAGGER_PATH,
  UNPREFIXED_ROUTES,
} from '../constants/index.js';

export function configureApiApp(app: NestExpressApplication): ConfigType<typeof appConfig> {
  const config = app.get<ConfigType<typeof appConfig>>(appConfig.KEY);
  // The API is the only process that issues tokens; fail fast instead of returning 500 on the first login.
  if (!app.get(AccessTokenService).canSign) throw new Error('JWT_PRIVATE_KEY is required for the API process');

  app.useLogger(app.get(Logger));
  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    exposedHeaders: [CORRELATION_ID_HEADER],
    allowedHeaders: ['authorization', 'content-type', CORRELATION_ID_HEADER, SHARE_TOKEN_HEADER],
  });
  app.setGlobalPrefix(API_PREFIX, {
    exclude: UNPREFIXED_ROUTES.map((path) => ({ path, method: RequestMethod.ALL })),
  });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: API_DEFAULT_VERSION });
  app.enableShutdownHooks();

  if (config.swaggerEnabled) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Collab Docs API').setVersion(API_DEFAULT_VERSION).addBearerAuth().build(),
    );
    SwaggerModule.setup(SWAGGER_PATH, app, document);
  }

  return config;
}
