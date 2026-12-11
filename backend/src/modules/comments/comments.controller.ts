import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ShareToken } from '../../common/decorators/share-token.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { SHARE_TOKEN_HEADER } from '../../constants/index.js';
import { CommentsService } from './comments.service.js';
import { CommentDto, CreateCommentDto, CreateThreadDto, ThreadDto, UpdateCommentDto } from './dto/comment.dto.js';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('comments')
@ApiBearerAuth()
@ApiHeader({ name: SHARE_TOKEN_HEADER, required: false })
@Controller()
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) {}

  @Get('documents/:documentId/threads')
  @ApiOkResponse({ type: [ThreadDto] })
  threads(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @ShareToken() shareToken?: string,
  ): Promise<ThreadDto[]> {
    return this.commentsService.listThreads(user.id, documentId, shareToken);
  }

  @Post('documents/:documentId/threads')
  @ApiCreatedResponse({ type: ThreadDto })
  createThread(
    @CurrentUser() user: AuthUser,
    @Param('documentId', uuid) documentId: string,
    @Body() dto: CreateThreadDto,
    @ShareToken() shareToken?: string,
  ): Promise<ThreadDto> {
    return this.commentsService.createThread(user.id, documentId, dto, shareToken);
  }

  @Post('threads/:threadId/comments')
  @ApiCreatedResponse({ type: CommentDto })
  reply(
    @CurrentUser() user: AuthUser,
    @Param('threadId', uuid) threadId: string,
    @Body() dto: CreateCommentDto,
    @ShareToken() shareToken?: string,
  ): Promise<CommentDto> {
    return this.commentsService.reply(user.id, threadId, dto, shareToken);
  }

  @Post('threads/:threadId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ThreadDto })
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('threadId', uuid) threadId: string,
    @ShareToken() shareToken?: string,
  ): Promise<ThreadDto> {
    return this.commentsService.setResolved(user.id, threadId, true, shareToken);
  }

  @Post('threads/:threadId/reopen')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ThreadDto })
  reopen(
    @CurrentUser() user: AuthUser,
    @Param('threadId', uuid) threadId: string,
    @ShareToken() shareToken?: string,
  ): Promise<ThreadDto> {
    return this.commentsService.setResolved(user.id, threadId, false, shareToken);
  }

  @Patch('comments/:commentId')
  @ApiOkResponse({ type: CommentDto })
  update(
    @CurrentUser() user: AuthUser,
    @Param('commentId', uuid) commentId: string,
    @Body() dto: UpdateCommentDto,
    @ShareToken() shareToken?: string,
  ): Promise<CommentDto> {
    return this.commentsService.update(user.id, commentId, dto, shareToken);
  }

  @Delete('comments/:commentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('commentId', uuid) commentId: string,
    @ShareToken() shareToken?: string,
  ): Promise<void> {
    return this.commentsService.remove(user.id, commentId, shareToken);
  }
}
