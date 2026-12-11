import { errorMessage, isApiError } from './errors';

export type ActionResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: string; code: string; fieldErrors?: Record<string, string> };

export const idleResult: ActionResult<never> | null = null;

export async function runAction<T>(operation: () => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    const data = await operation();
    return { ok: true, data, message };
  } catch (error) {
    if (isRedirectSignal(error)) throw error;
    return { ok: false, error: errorMessage(error), code: isApiError(error) ? error.code : 'UNKNOWN' };
  }
}

function isRedirectSignal(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'digest' in error &&
    typeof (error as { digest: unknown }).digest === 'string' &&
    /^NEXT_(REDIRECT|NOT_FOUND|HTTP_ERROR_FALLBACK)/.test((error as { digest: string }).digest)
  );
}
