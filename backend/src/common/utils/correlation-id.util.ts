import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CORRELATION_ID_HEADER } from '../../constants/index.js';

// RFC 9562 textual form (any version/variant). Anything else is replaced, so clients cannot inject arbitrary text
// into structured logs or collide with other requests' ids.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

export function resolveCorrelationId(req: IncomingMessage, res?: ServerResponse): string {
  const incoming = req.headers[CORRELATION_ID_HEADER];
  const id = isValidCorrelationId(incoming) ? incoming.toLowerCase() : randomUUID();

  req.headers[CORRELATION_ID_HEADER] = id;
  if (res && !res.headersSent) res.setHeader(CORRELATION_ID_HEADER, id);
  return id;
}
