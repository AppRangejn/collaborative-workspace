import { ApiProperty } from '@nestjs/swagger';
import { UserDto } from './user.dto.js';

export class AuthTokensDto {
  @ApiProperty()
  accessToken: string;

  @ApiProperty({ description: 'Seconds until the access token expires' })
  accessTokenExpiresIn: number;

  @ApiProperty()
  refreshToken: string;

  @ApiProperty({ type: String, format: 'date-time' })
  refreshTokenExpiresAt: string;

  @ApiProperty({ type: UserDto })
  user: UserDto;
}
