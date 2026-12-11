import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsString, Length, MaxLength } from 'class-validator';
import { WorkspaceRole } from '../../../generated/prisma/enums.js';
import { ASSIGNABLE_ROLES, type AssignableRole } from './member.dto.js';

export class CreateInvitationDto {
  @ApiProperty({ example: 'grace@example.com' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail()
  @MaxLength(320)
  email: string;

  @ApiProperty({ enum: ASSIGNABLE_ROLES })
  @IsIn(ASSIGNABLE_ROLES)
  role: AssignableRole;
}

export class AcceptInvitationByTokenDto {
  @ApiProperty()
  @IsString()
  @Length(20, 200)
  token: string;
}

export class InvitationWorkspaceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class InvitationDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  email: string;

  @ApiProperty({ enum: WorkspaceRole, enumName: 'WorkspaceRole' })
  role: WorkspaceRole;

  @ApiProperty({ type: InvitationWorkspaceDto })
  workspace: InvitationWorkspaceDto;

  @ApiPropertyOptional({ type: String, nullable: true })
  invitedByName: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}
