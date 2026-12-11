import { Module, ValidationPipe } from '@nestjs/common';
import { APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { CoreModule } from './infrastructure/core.module.js';
import { HttpMetricsInterceptor } from './infrastructure/metrics/http-metrics.interceptor.js';
import { StorageModule } from './infrastructure/storage/storage.module.js';
import { ThrottlerModule } from './infrastructure/throttler/throttler.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { CommentsModule } from './modules/comments/comments.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { SearchSyncModule } from './modules/search-sync/search-sync.module.js';
import { WorkspacesModule } from './modules/workspaces/workspaces.module.js';

@Module({
  imports: [
    CoreModule,
    StorageModule,
    ThrottlerModule,
    AuthModule,
    WorkspacesModule,
    DocumentsModule,
    CommentsModule,
    SearchSyncModule,
    BillingModule,
    NotificationsModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    },
    { provide: APP_INTERCEPTOR, useClass: HttpMetricsInterceptor },
  ],
})
export class AppModule {}
