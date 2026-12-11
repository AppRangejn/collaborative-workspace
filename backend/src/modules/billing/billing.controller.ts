import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiExcludeEndpoint, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { BillingEventsService } from './billing-events.service.js';
import { BillingService } from './billing.service.js';
import {
  BillingOverviewDto,
  CheckoutSessionDto,
  CreateCheckoutDto,
  ProviderDeliveryDto,
  WebhookAckDto,
} from './dto/billing.dto.js';
import { SIGNATURE_HEADER } from './webhook/webhook-signature.js';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('billing')
@Controller()
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly events: BillingEventsService,
  ) {}

  @ApiBearerAuth()
  @Get('workspaces/:workspaceId/billing')
  @ApiOkResponse({ type: BillingOverviewDto })
  overview(@CurrentUser() user: AuthUser, @Param('workspaceId', uuid) workspaceId: string): Promise<BillingOverviewDto> {
    return this.billingService.overview(user.id, workspaceId);
  }

  @ApiBearerAuth()
  @Post('workspaces/:workspaceId/billing/checkout')
  @ApiCreatedResponse({ type: CheckoutSessionDto })
  checkout(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', uuid) workspaceId: string,
    @Body() dto: CreateCheckoutDto,
  ): Promise<CheckoutSessionDto> {
    return this.billingService.createCheckout(user.id, workspaceId, dto);
  }

  @ApiBearerAuth()
  @Post('workspaces/:workspaceId/billing/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ProviderDeliveryDto })
  cancel(@CurrentUser() user: AuthUser, @Param('workspaceId', uuid) workspaceId: string): Promise<ProviderDeliveryDto> {
    return this.billingService.cancel(user.id, workspaceId);
  }

  @ApiBearerAuth()
  @Get('billing/checkout-sessions/:sessionId')
  @ApiOkResponse({ type: CheckoutSessionDto })
  session(@CurrentUser() user: AuthUser, @Param('sessionId') sessionId: string): Promise<CheckoutSessionDto> {
    return this.billingService.getCheckout(user.id, sessionId);
  }

  @ApiBearerAuth()
  @Post('billing/checkout-sessions/:sessionId/pay')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ProviderDeliveryDto, description: 'Mock provider: simulates a successful card payment' })
  pay(@CurrentUser() user: AuthUser, @Param('sessionId') sessionId: string): Promise<ProviderDeliveryDto> {
    return this.billingService.completeCheckout(user.id, sessionId);
  }

  @ApiBearerAuth()
  @Post('billing/mock-provider/events/:eventId/redeliver')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ProviderDeliveryDto, description: 'Mock provider: re-sends the same event (non-production only)' })
  redeliver(@CurrentUser() user: AuthUser, @Param('eventId') eventId: string): Promise<ProviderDeliveryDto> {
    return this.billingService.redeliver(user.id, eventId);
  }

  @Public()
  @SkipThrottle()
  @Post('billing/webhook')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers(SIGNATURE_HEADER) signature: string | undefined,
  ): Promise<WebhookAckDto> {
    const { duplicate } = await this.events.receive(req.rawBody, signature);
    return { received: true, duplicate };
  }
}
