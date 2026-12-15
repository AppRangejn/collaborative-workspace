import type { ApiErrorBody } from './contracts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly correlationId?: string;

  constructor(status: number, body: Partial<ApiErrorBody>) {
    const message = Array.isArray(body.message) ? body.message.join('; ') : (body.message ?? 'Request failed');
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.code ?? 'UNKNOWN';
    this.details = body.details;
    this.correlationId = body.correlationId;
  }
}

const MESSAGES: Readonly<Record<string, string>> = {
  UNAUTHORIZED: 'Your session has expired. Please sign in again.',
  INVALID_CREDENTIALS: 'Incorrect email or password.',
  EMAIL_TAKEN: 'An account with this email already exists.',
  FORBIDDEN: 'You do not have permission to do this.',
  NOT_FOUND: 'This page does not exist or you no longer have access to it.',
  PLAN_LIMIT_EXCEEDED: 'Your plan limit has been reached. Upgrade the workspace to continue.',
  INVALID_DOCUMENT_MOVE: 'A page cannot be moved inside itself.',
  PAGE_TOO_DEEP: 'Pages cannot be nested this deep. Move the page to a higher level.',
  INVITATION_INVALID: 'This invitation is invalid, expired or addressed to another email.',
  SHARE_LINK_INVALID: 'This link is invalid or has expired.',
  ATTACHMENT_INVALID: 'The file could not be attached.',
  CHECKOUT_SESSION_INVALID: 'This checkout session is no longer available.',
  TOO_MANY_REQUESTS: 'Too many attempts. Please wait a minute and try again.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable. Please try again shortly.',
  NETWORK_ERROR: 'Cannot reach the server. Check your connection and try again.',
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'VALIDATION_FAILED') return error.message;
    return MESSAGES[error.code] ?? error.message;
  }
  return 'Something went wrong. Please try again.';
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

export async function parseApiResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  const body: unknown = text ? JSON.parse(text) : undefined;
  if (!response.ok) throw new ApiError(response.status, (body ?? {}) as Partial<ApiErrorBody>);
  return body as T;
}

export function networkError(): ApiError {
  return new ApiError(503, { code: 'NETWORK_ERROR', message: 'Network error' });
}
