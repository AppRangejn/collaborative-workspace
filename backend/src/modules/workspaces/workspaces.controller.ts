import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { CreateInvitationDto, InvitationDto } from './dto/invitation.dto.js';
import { MemberDto, UpdateMemberRoleDto } from './dto/member.dto.js';
import { CreateWorkspaceDto, UpdateWorkspaceDto, WorkspaceDto } from './dto/workspace.dto.js';
import { InvitationsService } from './invitations.service.js';
import { WorkspacesService } from './workspaces.service.js';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('workspaces')
@ApiBearerAuth()
@Controller('workspaces')
export class WorkspacesController {
  constructor(
    private readonly workspacesService: WorkspacesService,
    private readonly invitationsService: InvitationsService,
  ) {}

  @Post()
  @ApiCreatedResponse({ type: WorkspaceDto })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateWorkspaceDto): Promise<WorkspaceDto> {
    return this.workspacesService.create(user.id, dto);
  }

  @Get()
  @ApiOkResponse({ type: [WorkspaceDto] })
  list(@CurrentUser() user: AuthUser): Promise<WorkspaceDto[]> {
    return this.workspacesService.listForUser(user.id);
  }

  @Get(':workspaceId')
  @ApiOkResponse({ type: WorkspaceDto })
  get(@CurrentUser() user: AuthUser, @Param('workspaceId', uuid) workspaceId: string): Promise<WorkspaceDto> {
    return this.workspacesService.get(user.id, workspaceId);
  }

  @Patch(':workspaceId')
  @ApiOkResponse({ type: WorkspaceDto })
  update(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', uuid) workspaceId: string,
    @Body() dto: UpdateWorkspaceDto,
  ): Promise<WorkspaceDto> {
    return this.workspacesService.update(user.id, workspaceId, dto);
  }

  @Delete(':workspaceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentUser() user: AuthUser, @Param('workspaceId', uuid) workspaceId: string): Promise<void> {
    return this.workspacesService.remove(user.id, workspaceId);
  }

  @Get(':workspaceId/members')
  @ApiOkResponse({ type: [MemberDto] })
  members(@CurrentUser() user: AuthUser, @Param('workspaceId', uuid) workspaceId: string): Promise<MemberDto[]> {
    return this.workspacesService.listMembers(user.id, workspaceId);
  }

  @Patch(':workspaceId/members/:userId')
  @ApiOkResponse({ type: MemberDto })
  updateMember(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', uuid) workspaceId: string,
    @Param('userId', uuid) memberId: string,
    @Body() dto: UpdateMemberRoleDto,
  ): Promise<MemberDto> {
    return this.workspacesService.updateMemberRole(user.id, workspaceId, memberId, dto);
  }

  @Delete(':workspaceId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeMember(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', uuid) workspaceId: string,
    @Param('userId', uuid) memberId: string,
  ): Promise<void> {
    return this.workspacesService.removeMember(user.id, workspaceId, memberId);
  }

  @Post(':workspaceId/invitations')
  @ApiCreatedResponse({ type: InvitationDto })
  invite(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', uuid) workspaceId: string,
    @Body() dto: CreateInvitationDto,
  ): Promise<InvitationDto> {
    return this.invitationsService.create(user.id, workspaceId, dto);
  }

  @Get(':workspaceId/invitations')
  @ApiOkResponse({ type: [InvitationDto] })
  invitations(@CurrentUser() user: AuthUser, @Param('workspaceId', uuid) workspaceId: string): Promise<InvitationDto[]> {
    return this.invitationsService.listForWorkspace(user.id, workspaceId);
  }

  @Delete(':workspaceId/invitations/:invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeInvitation(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', uuid) workspaceId: string,
    @Param('invitationId', uuid) invitationId: string,
  ): Promise<void> {
    return this.invitationsService.revoke(user.id, workspaceId, invitationId);
  }
}
