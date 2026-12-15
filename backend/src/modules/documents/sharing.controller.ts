import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { THROTTLE } from '../../constants/index.js';
import { trackByUser } from '../../infrastructure/throttler/throttle-trackers.js';
import { ShareToken } from '../../common/decorators/share-token.decorator.js';
import { MemberAccessDto, PublicationInfoDto, SetMemberAccessDto, UserRefDto } from './dto/document.dto.js';
import {
  CreateShareLinkDto,
  CreatedShareLinkDto,
  ResolveShareLinkDto,
  ResolvedShareLinkDto,
  ShareDto,
  ShareLinkDto,
  UpsertShareDto,
} from './dto/sharing.dto.js';
import { PublicationService } from './publication.service.js';
import { SharingService } from './sharing.service.js';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('sharing')
@ApiBearerAuth()
@Controller()
export class SharingController {
  constructor(
    private readonly sharingService: SharingService,
    private readonly publicationService: PublicationService,
  ) {}

  @Put('documents/:documentId/member-access')
  @ApiOkResponse({ type: MemberAccessDto, description: 'Workspace OWNER/ADMIN only' })
  setMemberAccess(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Body() dto: SetMemberAccessDto,
  ): Promise<MemberAccessDto> {
    return this.sharingService.setMemberAccess(user.id, documentId, dto);
  }

  @Get('documents/:documentId/mention-candidates')
  @ApiOkResponse({ type: [UserRefDto] })
  mentionCandidates(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @ShareToken() shareToken?: string,
  ): Promise<UserRefDto[]> {
    return this.sharingService.mentionCandidates(user.id, documentId, shareToken);
  }

  @Get('documents/:documentId/shares')
  @ApiOkResponse({ type: [ShareDto] })
  shares(@CurrentUser() user: AuthUser, @Param('documentId', uuid) documentId: string): Promise<ShareDto[]> {
    return this.sharingService.listShares(user.id, documentId);
  }

  @Throttle({ default: { ...THROTTLE.SHARE_BY_EMAIL, getTracker: trackByUser } })
  @Put('documents/:documentId/shares')
  @ApiOkResponse({ type: ShareDto })
  @ApiTooManyRequestsResponse({ description: 'Too many share requests' })
  share(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Body() dto: UpsertShareDto,
  ): Promise<ShareDto> {
    return this.sharingService.upsertShare(user.id, documentId, dto);
  }

  @Delete('documents/:documentId/shares/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  unshare(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Param('userId', uuid) userId: string,
  ): Promise<void> {
    return this.sharingService.removeShare(user.id, documentId, userId);
  }

  @Throttle({ default: { ...THROTTLE.SHARE_LINK_CREATE, getTracker: trackByUser } })
  @Post('documents/:documentId/share-links')
  @ApiCreatedResponse({ type: CreatedShareLinkDto })
  @ApiTooManyRequestsResponse({ description: 'Too many links created' })
  createLink(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Body() dto: CreateShareLinkDto,
  ): Promise<CreatedShareLinkDto> {
    return this.sharingService.createLink(user.id, documentId, dto);
  }

  @Get('documents/:documentId/share-links')
  @ApiOkResponse({ type: [ShareLinkDto] })
  links(@CurrentUser() user: AuthUser, @Param('documentId', uuid) documentId: string): Promise<ShareLinkDto[]> {
    return this.sharingService.listLinks(user.id, documentId);
  }

  @Delete('documents/:documentId/share-links/:linkId')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeLink(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Param('linkId', uuid) linkId: string,
  ): Promise<void> {
    return this.sharingService.revokeLink(user.id, documentId, linkId);
  }

  @Post('share-links/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ResolvedShareLinkDto })
  resolve(@Body() dto: ResolveShareLinkDto): Promise<ResolvedShareLinkDto> {
    return this.sharingService.resolveLink(dto.token);
  }

  @Throttle({ default: { ...THROTTLE.SHARE_LINK_CREATE, getTracker: trackByUser } })
  @Post('documents/:documentId/publication')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: PublicationInfoDto })
  publish(@CurrentUser() user: AuthUser, @Param('documentId', uuid) documentId: string): Promise<PublicationInfoDto> {
    return this.publicationService.publish(user.id, documentId);
  }

  @Delete('documents/:documentId/publication')
  @HttpCode(HttpStatus.NO_CONTENT)
  unpublish(@CurrentUser() user: AuthUser, @Param('documentId', uuid) documentId: string): Promise<void> {
    return this.publicationService.unpublish(user.id, documentId);
  }
}
