'use server';

import { redirect } from 'next/navigation';
import { api } from '@/lib/api/server';
import type { ActionResult } from '@/lib/api/action-result';
import type { AuthTokens } from '@/lib/api/contracts';
import { errorMessage, isApiError } from '@/lib/api/errors';
import { clearSession, readRefreshToken, storeSession } from '@/lib/auth/session';
import { safeNextPath } from '@/lib/auth/routes';

const field = (formData: FormData, name: string): string => {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
};

async function authenticate(path: '/auth/login' | '/auth/register', body: Record<string, string>, next: string): Promise<ActionResult> {
  try {
    const tokens = await api.post<AuthTokens>(path, body, { anonymous: true });
    await storeSession(tokens);
  } catch (error) {
    return { ok: false, error: errorMessage(error), code: isApiError(error) ? error.code : 'UNKNOWN' };
  }
  redirect(safeNextPath(next));
}

export async function login(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  return authenticate(
    '/auth/login',
    { email: field(formData, 'email').trim(), password: field(formData, 'password') },
    field(formData, 'next'),
  );
}

export async function register(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const password = field(formData, 'password');
  if (password.length < 8) {
    return { ok: false, error: 'Use at least 8 characters for the password.', code: 'VALIDATION_FAILED', fieldErrors: { password: 'At least 8 characters' } };
  }
  return authenticate(
    '/auth/register',
    { name: field(formData, 'name').trim(), email: field(formData, 'email').trim(), password },
    field(formData, 'next'),
  );
}

export async function logout(): Promise<void> {
  const refreshToken = await readRefreshToken();
  if (refreshToken) {
    try {
      await api.post('/auth/logout', { refreshToken });
    } catch {
      await clearSession();
    }
  }
  await clearSession();
  redirect('/login');
}
