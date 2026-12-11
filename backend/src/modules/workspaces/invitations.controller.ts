import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AcceptInvitationByTokenDto, InvitationDto } from './dto/invitation.dto.js';
import { WorkspaceDto } from './dto/workspace.dto.js';
import { InvitationsService } from './invitations.service.js';

@ApiTags('invitations')
@ApiBearerAuth()
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly invitationsService: InvitationsService) {}

  @Get()
  @ApiOkResponse({ type: [InvitationDto] })
  mine(@CurrentUser() user: AuthUser): Promise<InvitationDto[]> {
    return this.invitationsService.listForUser(user.email);
  }

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: WorkspaceDto })
  acceptByToken(@CurrentUser() user: AuthUser, @Body() dto: AcceptInvitationByTokenDto): Promise<WorkspaceDto> {
    return this.invitationsService.acceptByToken(user, dto.token);
  }

  @Post(':invitationId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: WorkspaceDto })
  accept(
    @CurrentUser() user: AuthUser,
    @Param('invitationId', new ParseUUIDPipe({ version: '7' })) invitationId: string,
  ): Promise<WorkspaceDto> {
    return this.invitationsService.acceptById(user, invitationId);
  }

  @Post(':invitationId/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  decline(
    @CurrentUser() user: AuthUser,
    @Param('invitationId', new ParseUUIDPipe({ version: '7' })) invitationId: string,
  ): Promise<void> {
    return this.invitationsService.decline(user, invitationId);
  }
}
