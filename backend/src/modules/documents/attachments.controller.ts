import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ShareToken } from '../../common/decorators/share-token.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { SHARE_TOKEN_HEADER } from '../../constants/index.js';
import { AttachmentsService } from './attachments.service.js';
import { AttachmentDto, AttachmentUploadDto, AttachmentUrlDto, CreateAttachmentDto } from './dto/attachment.dto.js';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('attachments')
@ApiBearerAuth()
@ApiHeader({ name: SHARE_TOKEN_HEADER, required: false })
@Controller()
export class AttachmentsController {
  constructor(private readonly attachmentsService: AttachmentsService) {}

  @Post('documents/:documentId/attachments')
  @ApiCreatedResponse({ type: AttachmentUploadDto })
  create(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Body() dto: CreateAttachmentDto,
    @ShareToken() shareToken?: string,
  ): Promise<AttachmentUploadDto> {
    return this.attachmentsService.createUpload(user.id, documentId, dto, shareToken);
  }

  @Post('attachments/:attachmentId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: AttachmentDto })
  complete(
    @CurrentUser() user: AuthUser,
    @Param('attachmentId', uuid) attachmentId: string,
    @ShareToken() shareToken?: string,
  ): Promise<AttachmentDto> {
    return this.attachmentsService.complete(user.id, attachmentId, shareToken);
  }

  @Get('attachments/:attachmentId/url')
  @ApiOkResponse({ type: AttachmentUrlDto })
  url(
    @CurrentUser() user: AuthUser,
    @Param('attachmentId', uuid) attachmentId: string,
    @ShareToken() shareToken?: string,
  ): Promise<AttachmentUrlDto> {
    return this.attachmentsService.downloadUrl(user.id, attachmentId, shareToken);
  }
}
