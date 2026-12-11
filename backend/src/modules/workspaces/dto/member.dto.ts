import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { WorkspaceRole } from '../../../generated/prisma/enums.js';
import { UserDto } from '../../auth/dto/user.dto.js';

export const ASSIGNABLE_ROLES = [WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, WorkspaceRole.VIEWER] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export class MemberDto {
  @ApiProperty({ type: UserDto })
  user: UserDto;

  @ApiProperty({ enum: WorkspaceRole, enumName: 'WorkspaceRole' })
  role: WorkspaceRole;

  @ApiProperty({ type: String, format: 'date-time' })
  joinedAt: string;
}

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: ASSIGNABLE_ROLES })
  @IsIn(ASSIGNABLE_ROLES)
  role: AssignableRole;
}
