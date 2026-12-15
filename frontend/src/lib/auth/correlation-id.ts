const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidCorrelationId(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Keeps a client-supplied correlation id only if it is a UUID; otherwise starts a new one. */
export function resolveCorrelationId(incoming: string | null | undefined): string {
  return isValidCorrelationId(incoming) ? incoming.toLowerCase() : crypto.randomUUID();
}
