import 'server-only';
import { serverConfig } from '../config';

export const INTERNAL_SECRET_HEADER = 'x-internal-secret';

export function internalCallerHeaders(): Record<string, string> {
  return { [INTERNAL_SECRET_HEADER]: serverConfig.internalApiSecret };
}
