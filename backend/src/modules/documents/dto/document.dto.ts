import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateIf } from 'class-validator';
import { CONTENT_LIMITS } from '../../../constants/index.js';
import { PageMemberAccess } from '../../../generated/prisma/enums.js';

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

  @ApiProperty({ description: 'Workspace OWNER/ADMIN: may restrict the page below the members\' roles' })
  canRestrict: boolean;
}

export class SetMemberAccessDto {
  @ApiProperty({
    enum: PageMemberAccess,
    enumName: 'PageMemberAccess',
    nullable: true,
    description: 'The most workspace members get from their role on this page and its subpages; null removes the restriction',
  })
  @ValidateIf((_o, value) => value !== null)
  @IsEnum(PageMemberAccess)
  memberAccess: PageMemberAccess | null;
}

export class MemberAccessDto {
  @ApiProperty({ enum: PageMemberAccess, enumName: 'PageMemberAccess', nullable: true, description: 'Set on this page' })
  memberAccess: PageMemberAccess | null;

  @ApiProperty({
    enum: PageMemberAccess,
    enumName: 'PageMemberAccess',
    nullable: true,
    description: 'What applies: the strictest restriction on this page or an ancestor',
  })
  inheritedMemberAccess: PageMemberAccess | null;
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

  @ApiProperty({ type: MemberAccessDto })
  restriction: MemberAccessDto;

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

  @ApiProperty({ enum: PageMemberAccess, enumName: 'PageMemberAccess', nullable: true, description: 'Restriction set on this page' })
  memberAccess: PageMemberAccess | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class SharedDocumentDto extends TreeNodeDto {
  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ enum: ['VIEW', 'COMMENT', 'EDIT'] })
  level: 'VIEW' | 'COMMENT' | 'EDIT';
}
