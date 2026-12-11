import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsString, Length, Max, Min } from 'class-validator';
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_SIZE_BYTES,
  type AttachmentMimeType,
} from '../../../constants/index.js';
import { AttachmentStatus } from '../../../generated/prisma/enums.js';

export class CreateAttachmentDto {
  @ApiProperty({ example: 'diagram.png' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 255)
  fileName: string;

  @ApiProperty({ enum: ALLOWED_ATTACHMENT_MIME_TYPES })
  @IsIn(ALLOWED_ATTACHMENT_MIME_TYPES)
  mimeType: AttachmentMimeType;

  @ApiProperty({ maximum: MAX_ATTACHMENT_SIZE_BYTES })
  @IsInt()
  @Min(1)
  @Max(MAX_ATTACHMENT_SIZE_BYTES)
  sizeBytes: number;
}

export class AttachmentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  documentId: string;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ enum: AttachmentStatus, enumName: 'AttachmentStatus' })
  status: AttachmentStatus;
}

export class AttachmentUploadDto {
  @ApiProperty({ type: AttachmentDto })
  attachment: AttachmentDto;

  @ApiProperty({ description: 'Presigned PUT URL' })
  uploadUrl: string;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  uploadHeaders: Record<string, string>;
}

export class AttachmentUrlDto {
  @ApiProperty()
  url: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;
}
