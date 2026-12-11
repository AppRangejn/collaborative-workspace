import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { AppEnv, appConfig } from '../../config/index.js';

export interface MailMessage {
  to: string;
  subject: string;
  link: string;
  correlationId?: string;
}

@Injectable()
export class MockMailerService {
  private readonly logger = new Logger(MockMailerService.name);

  constructor(@Inject(appConfig.KEY) private readonly app: ConfigType<typeof appConfig>) {}

  send(message: MailMessage): Promise<void> {
    const exposeLink = this.app.env === AppEnv.Development || this.app.env === AppEnv.Test;
    this.logger.log({
      event: 'email.sent',
      transport: 'mock',
      to: message.to,
      subject: message.subject,
      correlationId: message.correlationId,
      ...(exposeLink && { link: message.link }),
    });
    return Promise.resolve();
  }
}
