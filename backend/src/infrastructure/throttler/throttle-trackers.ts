import type { AuthenticatedRequest } from '../../common/types/auth-user.js';
import { normalizeEmail } from '../../common/utils/normalize.util.js';

const clientIp = (req: AuthenticatedRequest): string => req.ip ?? req.socket?.remoteAddress ?? 'unknown';

export function trackByAccountEmail(req: Record<string, unknown>): Promise<string> {
  const request = req as unknown as AuthenticatedRequest;
  const body = request.body as { email?: unknown } | undefined;
  const email = typeof body?.email === 'string' ? normalizeEmail(body.email) : '';
  return Promise.resolve(email ? `email:${email}` : `ip:${clientIp(request)}`);
}

export function trackByUser(req: Record<string, unknown>): Promise<string> {
  const request = req as unknown as AuthenticatedRequest;
  return Promise.resolve(request.user ? `user:${request.user.id}` : `ip:${clientIp(request)}`);
}
