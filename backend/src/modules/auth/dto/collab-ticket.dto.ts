import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CollabTicketRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('7')
  documentId: string;
}

export class CollabTicketDto {
  @ApiProperty({ description: 'Short-lived ticket accepted only by the collab gateway for this document' })
  ticket: string;

  @ApiProperty({ description: 'Seconds until the ticket can no longer open a connection' })
  expiresIn: number;
}
