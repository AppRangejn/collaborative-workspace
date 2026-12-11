import { ApiProperty } from '@nestjs/swagger';
import type { Block } from '../content/block.types.js';

export class PublicPageDto {
  @ApiProperty()
  slug: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: 'array', items: { type: 'object' }, description: 'Sanitized blocks' })
  blocks: Block[];

  @ApiProperty()
  contentVersion: number;

  @ApiProperty({ type: String, format: 'date-time' })
  publishedAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}
