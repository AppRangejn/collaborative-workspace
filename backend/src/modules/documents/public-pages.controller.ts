import { Controller, Get, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import { ApiFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { UnthrottledForInternalCaller } from '../../common/decorators/internal-caller.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { AttachmentsService } from './attachments.service.js';
import { PublicPageDto } from './dto/public-page.dto.js';
import { PublicationService } from './publication.service.js';
import { SlugPipe } from './slug.pipe.js';

@ApiTags('public')
@Public()
@UnthrottledForInternalCaller()
@Controller('public/pages')
export class PublicPagesController {
  constructor(
    private readonly publicationService: PublicationService,
    private readonly attachmentsService: AttachmentsService,
  ) {}

  @Get(':slug')
  @ApiOkResponse({ type: PublicPageDto })
  page(@Param('slug', SlugPipe) slug: string): Promise<PublicPageDto> {
    return this.publicationService.publicPage(slug);
  }

  @Get(':slug/attachments/:attachmentId')
  @ApiFoundResponse({ description: 'Redirects to a short-lived signed URL' })
  async attachment(
    @Param('slug', SlugPipe) slug: string,
    @Param('attachmentId', new ParseUUIDPipe({ version: '7' })) attachmentId: string,
    @Res() res: Response,
  ): Promise<void> {
    res.redirect(302, await this.attachmentsService.publicUrl(slug, attachmentId));
  }
}
