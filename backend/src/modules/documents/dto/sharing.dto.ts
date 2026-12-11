import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsEmail, IsEnum, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { DocumentAccessLevel } from '../../../generated/prisma/enums.js';
import { UserDto } from '../../auth/dto/user.dto.js';

export const LINK_LEVELS = [DocumentAccessLevel.VIEW, DocumentAccessLevel.EDIT] as const;
export type LinkLevel = (typeof LINK_LEVELS)[number];

export class UpsertShareDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail()
  @MaxLength(320)
  email: string;

  @ApiProperty({ enum: DocumentAccessLevel, enumName: 'DocumentAccessLevel' })
  @IsEnum(DocumentAccessLevel)
  level: DocumentAccessLevel;
}

export class ShareDto {
  @ApiProperty({ type: UserDto })
  user: UserDto;

  @ApiProperty({ enum: DocumentAccessLevel, enumName: 'DocumentAccessLevel' })
  level: DocumentAccessLevel;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class CreateShareLinkDto {
  @ApiProperty({ enum: LINK_LEVELS })
  @IsIn(LINK_LEVELS)
  level: LinkLevel;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  @IsOptional()
  @IsDateString({ strict: true })
  expiresAt?: string;
}

export class ShareLinkDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: LINK_LEVELS })
  level: LinkLevel;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  expiresAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class CreatedShareLinkDto extends ShareLinkDto {
  @ApiProperty({ description: 'Returned only once' })
  token: string;

  @ApiProperty()
  url: string;
}

export class ResolveShareLinkDto {
  @ApiProperty()
  @IsString()
  @Length(20, 200)
  token: string;
}

export class ResolvedShareLinkDto {
  @ApiProperty({ format: 'uuid' })
  documentId: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty({ enum: LINK_LEVELS })
  level: LinkLevel;
}
