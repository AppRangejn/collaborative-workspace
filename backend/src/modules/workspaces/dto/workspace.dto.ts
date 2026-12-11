import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { PlanCode, WorkspaceRole } from '../../../generated/prisma/enums.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'Acme Inc.' })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name: string;
}

export class UpdateWorkspaceDto extends CreateWorkspaceDto {}

export class WorkspaceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: WorkspaceRole, enumName: 'WorkspaceRole' })
  role: WorkspaceRole;

  @ApiProperty({ enum: PlanCode, enumName: 'PlanCode' })
  plan: PlanCode;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}
