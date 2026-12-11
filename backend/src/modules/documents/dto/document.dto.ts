import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Length, MaxLength, ValidateIf } from 'class-validator';
import { CONTENT_LIMITS } from '../../../constants/index.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateDocumentDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('7')
  parentId?: string | null;

  @ApiPropertyOptional({ maxLength: CONTENT_LIMITS.TITLE_MAX })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(CONTENT_LIMITS.TITLE_MAX)
  title?: string;
}

export class UpdateDocumentDto {
  @ApiPropertyOptional({ nullable: true, maxLength: 64, example: '📄' })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsString()
  @Length(1, 64)
  icon?: string | null;
}

export class MoveDocumentDto {
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  @ValidateIf((_o, value) => value !== null)
  @IsUUID('7')
  parentId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String, description: 'Sibling to place the document after; null places it first' })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsUUID('7')
  afterId?: string | null;
}

export class DocumentPermissionsDto {
  @ApiProperty({ enum: ['NONE', 'VIEW', 'COMMENT', 'EDIT'] })
  level: 'NONE' | 'VIEW' | 'COMMENT' | 'EDIT';

  @ApiProperty()
  canView: boolean;

  @ApiProperty()
  canComment: boolean;

  @ApiProperty()
  canEdit: boolean;

  @ApiProperty()
  canManage: boolean;
}

export class PublicationInfoDto {
  @ApiProperty()
  slug: string;

  @ApiProperty()
  url: string;

  @ApiProperty({ type: String, format: 'date-time' })
  publishedAt: string;
}

export class UserRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class DocumentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  parentId: string | null;

  @ApiProperty()
  title: string;

  @ApiProperty({ nullable: true, type: String })
  icon: string | null;

  @ApiProperty()
  contentVersion: number;

  @ApiProperty({ type: DocumentPermissionsDto })
  permissions: DocumentPermissionsDto;

  @ApiProperty({ type: PublicationInfoDto, nullable: true })
  publication: PublicationInfoDto | null;

  @ApiProperty({ type: UserRefDto, nullable: true })
  lastEditedBy: UserRefDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  deletedAt: string | null;
}

export class TreeNodeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  parentId: string | null;

  @ApiProperty()
  title: string;

  @ApiProperty({ nullable: true, type: String })
  icon: string | null;

  @ApiProperty()
  position: number;

  @ApiProperty()
  isPublished: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class SharedDocumentDto extends TreeNodeDto {
  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ enum: ['VIEW', 'COMMENT', 'EDIT'] })
  level: 'VIEW' | 'COMMENT' | 'EDIT';
}
