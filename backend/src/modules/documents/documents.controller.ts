import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ShareToken } from '../../common/decorators/share-token.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { SHARE_TOKEN_HEADER } from '../../constants/index.js';
import { DocumentsService } from './documents.service.js';
import {
  CreateDocumentDto,
  DocumentDto,
  MoveDocumentDto,
  SharedDocumentDto,
  TreeNodeDto,
  UpdateDocumentDto,
} from './dto/document.dto.js';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('documents')
@ApiBearerAuth()
@Controller()
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Get('workspaces/:workspaceId/documents/tree')
  @ApiOkResponse({ type: [TreeNodeDto] })
  tree(@CurrentUser() user: AuthUser, @Param('workspaceId', uuid) workspaceId: string): Promise<TreeNodeDto[]> {
    return this.documentsService.tree(user.id, workspaceId);
  }

  @Get('workspaces/:workspaceId/documents/trash')
  @ApiOkResponse({ type: [TreeNodeDto] })
  trash(@CurrentUser() user: AuthUser, @Param('workspaceId', uuid) workspaceId: string): Promise<TreeNodeDto[]> {
    return this.documentsService.trash(user.id, workspaceId);
  }

  @Post('workspaces/:workspaceId/documents')
  @ApiCreatedResponse({ type: DocumentDto })
  create(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', uuid) workspaceId: string,
    @Body() dto: CreateDocumentDto,
  ): Promise<DocumentDto> {
    return this.documentsService.create(user.id, workspaceId, dto);
  }

  @Get('documents/shared-with-me')
  @ApiOkResponse({ type: [SharedDocumentDto] })
  sharedWithMe(@CurrentUser() user: AuthUser): Promise<SharedDocumentDto[]> {
    return this.documentsService.sharedWithMe(user.id);
  }

  @Get('documents/:documentId')
  @ApiHeader({ name: SHARE_TOKEN_HEADER, required: false })
  @ApiOkResponse({ type: DocumentDto })
  get(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @ShareToken() shareToken?: string,
  ): Promise<DocumentDto> {
    return this.documentsService.get(user.id, documentId, shareToken);
  }

  @Patch('documents/:documentId')
  @ApiHeader({ name: SHARE_TOKEN_HEADER, required: false })
  @ApiOkResponse({ type: DocumentDto })
  update(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Body() dto: UpdateDocumentDto,
    @ShareToken() shareToken?: string,
  ): Promise<DocumentDto> {
    return this.documentsService.update(user.id, documentId, dto, shareToken);
  }

  @Post('documents/:documentId/move')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: [TreeNodeDto] })
  move(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Body() dto: MoveDocumentDto,
  ): Promise<TreeNodeDto[]> {
    return this.documentsService.move(user.id, documentId, dto);
  }

  @Delete('documents/:documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: AuthUser, @Param('documentId', uuid) documentId: string): Promise<void> {
    return this.documentsService.remove(user.id, documentId);
  }

  @Post('documents/:documentId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DocumentDto })
  restore(@CurrentUser() user: AuthUser, @Param('documentId', uuid) documentId: string): Promise<DocumentDto> {
    return this.documentsService.restore(user.id, documentId);
  }
}
