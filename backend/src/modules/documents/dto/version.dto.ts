import { ApiProperty } from '@nestjs/swagger';
import { SnapshotReason } from '../../../generated/prisma/enums.js';
import type { Block } from '../content/block.types.js';
import { UserRefDto } from './document.dto.js';

export class VersionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: SnapshotReason, enumName: 'SnapshotReason' })
  reason: SnapshotReason;

  @ApiProperty()
  contentVersion: number;

  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy: UserRefDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class VersionContentDto extends VersionDto {
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  blocks: Block[];
}
