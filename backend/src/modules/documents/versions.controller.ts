import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ShareToken } from '../../common/decorators/share-token.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { SHARE_TOKEN_HEADER, THROTTLE } from '../../constants/index.js';
import { trackByUser } from '../../infrastructure/throttler/throttle-trackers.js';
import { SnapshotReason } from '../../generated/prisma/enums.js';
import { DocumentVersionsService, SnapshotSummary } from '../collab-gateway/persistence/document-versions.service.js';
import { DocumentAccessService } from './access/document-access.service.js';
import { VersionContentDto, VersionDto } from './dto/version.dto.js';

const uuid = new ParseUUIDPipe({ version: '7' });

const toVersionDto = (s: SnapshotSummary): VersionDto => ({
  id: s.id,
  title: s.title,
  reason: s.reason,
  contentVersion: s.contentVersion,
  createdBy: s.createdBy,
  createdAt: s.createdAt.toISOString(),
});

@ApiTags('versions')
@ApiBearerAuth()
@ApiHeader({ name: SHARE_TOKEN_HEADER, required: false })
@Controller('documents/:documentId/versions')
export class VersionsController {
  constructor(
    private readonly versions: DocumentVersionsService,
    private readonly access: DocumentAccessService,
  ) {}

  @Get()
  @ApiOkResponse({ type: [VersionDto] })
  async list(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @ShareToken() shareToken?: string,
  ): Promise<VersionDto[]> {
    await this.access.require({ userId: user.id, documentId, shareToken }, 'view');
    return (await this.versions.list(documentId)).map(toVersionDto);
  }

  @Post()
  @Throttle({ default: { ...THROTTLE.VERSION_WRITE, getTracker: trackByUser } })
  @ApiCreatedResponse({ type: VersionDto })
  @ApiTooManyRequestsResponse({ description: 'Too many versions saved or restored in a short time' })
  async create(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @ShareToken() shareToken?: string,
  ): Promise<VersionDto> {
    await this.access.require({ userId: user.id, documentId, shareToken }, 'edit');
    return toVersionDto(await this.versions.createFromStorage(documentId, SnapshotReason.MANUAL, user.id));
  }

  @Get(':versionId')
  @ApiOkResponse({ type: VersionContentDto })
  async get(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Param('versionId', uuid) versionId: string,
    @ShareToken() shareToken?: string,
  ): Promise<VersionContentDto> {
    await this.access.require({ userId: user.id, documentId, shareToken }, 'view');
    const { summary, content } = await this.versions.content(documentId, versionId);
    return Object.assign(toVersionDto(summary), { blocks: content.blocks });
  }

  @Post(':versionId/restore')
  @Throttle({ default: { ...THROTTLE.VERSION_WRITE, getTracker: trackByUser } })
  @ApiTooManyRequestsResponse({ description: 'Too many versions saved or restored in a short time' })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: VersionDto, description: 'The snapshot taken right before restoring' })
  async restore(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Param('versionId', uuid) versionId: string,
    @ShareToken() shareToken?: string,
  ): Promise<VersionDto> {
    await this.access.require({ userId: user.id, documentId, shareToken }, 'edit');
    return toVersionDto(await this.versions.restore(documentId, versionId, user.id));
  }
}
