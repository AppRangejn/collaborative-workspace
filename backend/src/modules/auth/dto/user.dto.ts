import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Prisma } from '../../../generated/prisma/client.js';

export class UserDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  avatarUrl: string | null;
}

export const toUserDto = (user: {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}): UserDto => ({ id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl });

export const publicUserSelect = { id: true, email: true, name: true, avatarUrl: true } satisfies Prisma.UserSelect;
