import { Module } from '@nestjs/common';
import { DocumentAccessService } from './document-access.service.js';

@Module({
  providers: [DocumentAccessService],
  exports: [DocumentAccessService],
})
export class DocumentAccessModule {}
