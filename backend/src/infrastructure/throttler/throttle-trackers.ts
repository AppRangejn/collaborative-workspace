import type { AuthenticatedRequest } from '../../common/types/auth-user.js';
import { sha256Hex } from '../../common/utils/crypto.util.js';

const clientIp = (req: AuthenticatedRequest): string => req.ip ?? req.socket?.remoteAddress ?? 'unknown';

export function trackByUser(req: Record<string, unknown>): Promise<string> {
  const request = req as unknown as AuthenticatedRequest;
  return Promise.resolve(request.user ? `user:${request.user.id}` : `ip:${clientIp(request)}`);
}

export function trackGlobally(): Promise<string> {
  return Promise.resolve('global');
}

export function trackByRefreshToken(req: Record<string, unknown>): Promise<string> {
  const request = req as unknown as AuthenticatedRequest;
  const body = request.body as { refreshToken?: unknown } | undefined;
  const token = typeof body?.refreshToken === 'string' ? body.refreshToken : '';
  return Promise.resolve(token ? `refresh:${sha256Hex(token)}` : `ip:${clientIp(request)}`);
}
