import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CORRELATION_ID_HEADER } from '../../constants/index.js';

/**
 * Idempotent: the first caller (logger or CLS middleware) generates the id and
 * stores it on the request header; later callers read the same value.
 */
export function resolveCorrelationId(
  req: IncomingMessage,
  res?: ServerResponse,
): string {
  const incoming = req.headers[CORRELATION_ID_HEADER];
  const id =
    typeof incoming === 'string' && incoming.length > 0 && incoming.length <= 128
      ? incoming
      : randomUUID();

  req.headers[CORRELATION_ID_HEADER] = id;
  if (res && !res.headersSent) res.setHeader(CORRELATION_ID_HEADER, id);
  return id;
}
