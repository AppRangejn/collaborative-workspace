import { Module } from '@nestjs/common';
import { DocumentAccessService } from './document-access.service.js';

/** No controllers: imported by both the REST API and the collab gateway. */
@Module({
  providers: [DocumentAccessService],
  exports: [DocumentAccessService],
})
export class DocumentAccessModule {}
