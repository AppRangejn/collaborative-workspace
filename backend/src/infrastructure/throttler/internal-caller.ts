import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { safeEqual } from '../../common/utils/crypto.util.js';
import { INTERNAL_CALLER_UNTHROTTLED_KEY, INTERNAL_SECRET_HEADER } from '../../constants/index.js';

const reflector = new Reflector();

export function isInternalSecret(provided: unknown, expected: string): boolean {
  return typeof provided === 'string' && provided.length > 0 && expected.length > 0 && safeEqual(provided, expected);
}

export function skipThrottleForInternalCaller(context: ExecutionContext, expectedSecret: string): boolean {
  if (context.getType() !== 'http') return false;
  const allowed = reflector.getAllAndOverride<boolean>(INTERNAL_CALLER_UNTHROTTLED_KEY, [context.getHandler(), context.getClass()]);
  if (!allowed) return false;
  const request = context.switchToHttp().getRequest<{ headers: Record<string, unknown> }>();
  return isInternalSecret(request.headers[INTERNAL_SECRET_HEADER], expectedSecret);
}
