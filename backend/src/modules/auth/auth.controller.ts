import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { THROTTLE } from '../../constants/index.js';
import { trackByRefreshToken, trackByUser } from '../../infrastructure/throttler/throttle-trackers.js';
import { AuthService } from './auth.service.js';
import { AuthTokensDto } from './dto/auth-tokens.dto.js';
import { CollabTicketDto, CollabTicketRequestDto } from './dto/collab-ticket.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { UserDto } from './dto/user.dto.js';
import type { RefreshContext } from './refresh-token.service.js';

const contextOf = (req: Request): RefreshContext => ({
  userAgent: req.headers['user-agent'],
  ip: req.ip,
});

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle({ default: { ...THROTTLE.REGISTER, getTracker: trackByUser } })
  @Post('register')
  @ApiOkResponse({ type: AuthTokensDto })
  register(@Body() dto: RegisterDto, @Req() req: Request): Promise<AuthTokensDto> {
    return this.authService.register(dto, contextOf(req));
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: AuthTokensDto })
  @ApiTooManyRequestsResponse({ description: 'Too many failed sign-in attempts' })
  login(@Body() dto: LoginDto, @Req() req: Request): Promise<AuthTokensDto> {
    return this.authService.login(dto, contextOf(req));
  }

  @Public()
  @Throttle({ default: { ...THROTTLE.REFRESH, getTracker: trackByRefreshToken } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: AuthTokensDto })
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request): Promise<AuthTokensDto> {
    return this.authService.refresh(dto.refreshToken, contextOf(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Body() dto: RefreshTokenDto): Promise<void> {
    return this.authService.logout(dto.refreshToken);
  }

  @ApiBearerAuth()
  @Post('collab-ticket')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ...THROTTLE.COLLAB_TICKET, getTracker: trackByUser } })
  @ApiOkResponse({ type: CollabTicketDto, description: 'Ticket for opening a WebSocket to the collab gateway' })
  collabTicket(@Headers('authorization') authorization: string | undefined, @Body() dto: CollabTicketRequestDto): Promise<CollabTicketDto> {
    return this.authService.collabTicket(authorization, dto.documentId);
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOkResponse({ type: UserDto })
  me(@CurrentUser() user: AuthUser): Promise<UserDto> {
    return this.authService.me(user.id);
  }
}
