import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { CheckoutSessionStatus, PaymentStatus, PlanCode, SubscriptionStatus } from '../../../generated/prisma/enums.js';

export const PAID_PLANS = [PlanCode.PRO, PlanCode.TEAM] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];

export class CreateCheckoutDto {
  @ApiProperty({ enum: PAID_PLANS })
  @IsIn(PAID_PLANS)
  plan: PaidPlan;
}

export class PlanLimitsDto {
  @ApiProperty()
  maxMembers: number;

  @ApiProperty()
  maxDocuments: number;

  @ApiProperty()
  maxStorageBytes: number;
}

export class UsageDto {
  @ApiProperty()
  members: number;

  @ApiProperty()
  pendingInvitations: number;

  @ApiProperty()
  documents: number;

  @ApiProperty()
  storageBytes: number;
}

export class PlanOfferDto {
  @ApiProperty({ enum: PlanCode, enumName: 'PlanCode' })
  plan: PlanCode;

  @ApiProperty()
  amountCents: number;

  @ApiProperty()
  currency: string;

  @ApiProperty({ type: PlanLimitsDto })
  limits: PlanLimitsDto;
}

export class PaymentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: PlanCode, enumName: 'PlanCode' })
  plan: PlanCode;

  @ApiProperty()
  amountCents: number;

  @ApiProperty()
  currency: string;

  @ApiProperty({ enum: PaymentStatus, enumName: 'PaymentStatus' })
  status: PaymentStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  paidAt: string | null;
}

export class BillingOverviewDto {
  @ApiProperty({ enum: PlanCode, enumName: 'PlanCode' })
  plan: PlanCode;

  @ApiProperty({ enum: SubscriptionStatus, enumName: 'SubscriptionStatus' })
  status: SubscriptionStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  currentPeriodEnd: string | null;

  @ApiProperty({ type: PlanLimitsDto })
  limits: PlanLimitsDto;

  @ApiProperty({ type: UsageDto })
  usage: UsageDto;

  @ApiProperty({ type: [PlanOfferDto] })
  plans: PlanOfferDto[];

  @ApiProperty({ type: [PaymentDto], description: 'Visible to owners and admins only' })
  payments: PaymentDto[];
}

export class CheckoutSessionDto {
  @ApiProperty({ description: 'Provider checkout session id (cs_...)' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  workspaceId: string;

  @ApiProperty()
  workspaceName: string;

  @ApiProperty({ enum: PlanCode, enumName: 'PlanCode' })
  plan: PlanCode;

  @ApiProperty()
  amountCents: number;

  @ApiProperty()
  currency: string;

  @ApiProperty({ enum: CheckoutSessionStatus, enumName: 'CheckoutSessionStatus' })
  status: CheckoutSessionStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;

  @ApiProperty()
  checkoutUrl: string;
}

export class ProviderDeliveryDto {
  @ApiProperty()
  eventId: string;

  @ApiProperty()
  delivered: boolean;

  @ApiProperty()
  status: number;
}

export class WebhookAckDto {
  @ApiProperty()
  received: boolean;

  @ApiProperty()
  duplicate: boolean;
}
