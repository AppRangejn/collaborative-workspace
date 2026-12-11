import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { CONTENT_LIMITS } from '../../../constants/index.js';
import { UserRefDto } from '../../documents/dto/document.dto.js';

export class CreateCommentDto {
  @ApiProperty({ maxLength: CONTENT_LIMITS.COMMENT_MAX })
  @IsString()
  @Length(1, CONTENT_LIMITS.COMMENT_MAX)
  body: string;

  @ApiPropertyOptional({ type: [String], format: 'uuid', maxItems: 20 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('7', { each: true })
  mentionedUserIds?: string[];
}

export class CreateThreadDto extends CreateCommentDto {
  @ApiProperty({ example: 'b-1a2b3c' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  blockId: string;
}

export class UpdateCommentDto extends CreateCommentDto {}

export class CommentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  threadId: string;

  @ApiProperty({ type: UserRefDto, nullable: true })
  author: UserRefDto | null;

  @ApiProperty()
  body: string;

  @ApiProperty({ type: [UserRefDto] })
  mentions: UserRefDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  editedAt: string | null;

  @ApiProperty()
  deleted: boolean;
}

export class ThreadDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  documentId: string;

  @ApiProperty()
  blockId: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt: string | null;

  @ApiProperty({ type: UserRefDto, nullable: true })
  resolvedBy: UserRefDto | null;

  @ApiProperty({ type: [CommentDto] })
  comments: CommentDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}
