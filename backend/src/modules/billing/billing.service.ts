import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { AppEnv, appConfig, frontendConfig } from '../../config/index.js';
import { AppException, ErrorCode, NotFoundAppException } from '../../common/exceptions/index.js';
import { CHECKOUT_SESSION_TTL_MS, PLAN_LIMITS, PLAN_PRICES } from '../../constants/index.js';
import { CheckoutSessionStatus, PlanCode, WorkspaceRole } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { WorkspaceAccessService } from '../workspaces/access/workspace-access.service.js';
import { canManageWorkspace } from '../workspaces/access/workspace-roles.js';
import { BillingOverviewDto, CheckoutSessionDto, CreateCheckoutDto, ProviderDeliveryDto } from './dto/billing.dto.js';
import { MockPaymentProvider } from './mock-provider/mock-payment-provider.service.js';
import { PlanLimitsService } from './plan-limits/plan-limits.service.js';

const invalidSession = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCode.CheckoutSessionInvalid, message);

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: WorkspaceAccessService,
    private readonly planLimits: PlanLimitsService,
    private readonly provider: MockPaymentProvider,
    @Inject(frontendConfig.KEY) private readonly frontend: ConfigType<typeof frontendConfig>,
    @Inject(appConfig.KEY) private readonly app: ConfigType<typeof appConfig>,
  ) {}

  async overview(userId: string, workspaceId: string): Promise<BillingOverviewDto> {
    const role = await this.access.requireMember(userId, workspaceId);
    const [usage, subscription, payments] = await Promise.all([
      this.planLimits.getUsage(workspaceId),
      this.prisma.subscription.findUniqueOrThrow({ where: { workspaceId } }),
      canManageWorkspace(role)
        ? this.prisma.payment.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 20 })
        : Promise.resolve([]),
    ]);
    return {
      plan: subscription.plan,
      status: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
      limits: usage.limits,
      usage: {
        members: usage.members,
        pendingInvitations: usage.pendingInvitations,
        documents: usage.documents,
        storageBytes: usage.storageBytes,
      },
      plans: Object.values(PlanCode).map((plan) => ({ plan, ...PLAN_PRICES[plan], limits: PLAN_LIMITS[plan] })),
      payments: payments.map((p) => ({
        id: p.id,
        plan: p.plan,
        amountCents: p.amountCents,
        currency: p.currency,
        status: p.status,
        paidAt: p.paidAt?.toISOString() ?? null,
      })),
    };
  }

  async createCheckout(userId: string, workspaceId: string, dto: CreateCheckoutDto): Promise<CheckoutSessionDto> {
    await this.access.requireRole(userId, workspaceId, WorkspaceRole.ADMIN);
    const subscription = await this.prisma.subscription.findUniqueOrThrow({ where: { workspaceId } });
    if (subscription.plan === dto.plan) throw invalidSession(`The workspace is already on the ${dto.plan} plan`);
    await this.planLimits.assertUsageFits(workspaceId, dto.plan);

    const price = PLAN_PRICES[dto.plan];
    const session = await this.prisma.checkoutSession.create({
      data: {
        workspaceId,
        externalId: this.provider.newCheckoutSessionId(),
        plan: dto.plan,
        amountCents: price.amountCents,
        currency: price.currency,
        createdById: userId,
        expiresAt: new Date(Date.now() + CHECKOUT_SESSION_TTL_MS),
      },
      include: { workspace: { select: { name: true } } },
    });
    this.logger.log({ event: 'billing.checkout_created', workspaceId, sessionId: session.externalId, plan: dto.plan });
    return this.toSessionDto(session);
  }

  async getCheckout(userId: string, externalId: string): Promise<CheckoutSessionDto> {
    const session = await this.findSessionForAdmin(userId, externalId);
    return this.toSessionDto(session);
  }

  async completeCheckout(userId: string, externalId: string): Promise<ProviderDeliveryDto> {
    const session = await this.findSessionForAdmin(userId, externalId);
    if (session.status !== CheckoutSessionStatus.OPEN) throw invalidSession('This checkout session is no longer open');
    if (session.expiresAt.getTime() <= Date.now()) {
      await this.prisma.checkoutSession.update({ where: { id: session.id }, data: { status: CheckoutSessionStatus.EXPIRED } });
      throw invalidSession('This checkout session has expired');
    }
    const subscription = await this.prisma.subscription.findUniqueOrThrow({ where: { workspaceId: session.workspaceId } });
    return this.provider.completeCheckout({
      externalId: session.externalId,
      workspaceId: session.workspaceId,
      plan: session.plan,
      amountCents: session.amountCents,
      currency: session.currency,
      customerId: subscription.externalCustomerId,
    });
  }

  async cancel(userId: string, workspaceId: string): Promise<ProviderDeliveryDto> {
    await this.access.requireRole(userId, workspaceId, WorkspaceRole.ADMIN);
    const subscription = await this.prisma.subscription.findUniqueOrThrow({ where: { workspaceId } });
    if (subscription.plan === PlanCode.FREE) throw invalidSession('The workspace is already on the FREE plan');
    await this.planLimits.assertUsageFits(workspaceId, PlanCode.FREE);
    this.logger.log({ event: 'billing.cancel_requested', workspaceId, plan: subscription.plan, userId });
    return this.provider.cancelSubscription({
      workspaceId,
      externalSubscriptionId: subscription.externalSubscriptionId,
      customerId: subscription.externalCustomerId,
    });
  }

  async redeliver(userId: string, eventId: string): Promise<ProviderDeliveryDto> {
    if (this.app.env === AppEnv.Production) throw new NotFoundAppException('Event');
    const event = await this.provider.storedEvent(eventId);
    if (!event) throw new NotFoundAppException('Event');
    await this.access.requireRole(userId, event.data.object.metadata.workspaceId, WorkspaceRole.ADMIN);
    const delivery = await this.provider.redeliver(eventId);
    if (!delivery) throw new NotFoundAppException('Event');
    return delivery;
  }

  private async findSessionForAdmin(userId: string, externalId: string) {
    const session = await this.prisma.checkoutSession.findUnique({
      where: { externalId },
      include: { workspace: { select: { name: true } } },
    });
    if (!session) throw new NotFoundAppException('Checkout session');
    await this.access.requireRole(userId, session.workspaceId, WorkspaceRole.ADMIN);
    return session;
  }

  private toSessionDto(session: {
    externalId: string;
    workspaceId: string;
    plan: PlanCode;
    amountCents: number;
    currency: string;
    status: CheckoutSessionStatus;
    expiresAt: Date;
    workspace: { name: string };
  }): CheckoutSessionDto {
    return {
      id: session.externalId,
      workspaceId: session.workspaceId,
      workspaceName: session.workspace.name,
      plan: session.plan,
      amountCents: session.amountCents,
      currency: session.currency,
      status: session.status,
      expiresAt: session.expiresAt.toISOString(),
      checkoutUrl: `${this.frontend.url}/billing/checkout/${session.externalId}`,
    };
  }
}
