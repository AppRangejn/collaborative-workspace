import 'server-only';
import { redirect } from 'next/navigation';
import { serverConfig } from '../config';
import { forwardedRequestHeaders, readAccessToken } from '../auth/session';
import { SHARE_TOKEN_HEADER } from '../auth/cookies';
import { ApiError, networkError, parseApiResponse } from './errors';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface RequestOptions {
  body?: unknown;
  shareToken?: string;
  anonymous?: boolean;
  query?: Record<string, string | number | boolean | undefined>;
}

const PATH_VALUE = /^[A-Za-z0-9_-]{1,128}$/;
const UNSAFE_SEGMENT = /^\.{1,2}$|%2e|%2f|%5c|\\/i;

const notFound = () => new ApiError(404, { code: 'NOT_FOUND', message: 'Not found' });

export function apiPath(strings: TemplateStringsArray, ...values: string[]): string {
  return strings.reduce((path, part, index) => {
    const value: unknown = values[index - 1];
    if (typeof value !== 'string' || !PATH_VALUE.test(value)) throw notFound();
    return `${path}${value}${part}`;
  });
}

export function isSafeApiPath(path: string): boolean {
  const [pathname = ''] = path.split('?');
  return pathname.startsWith('/') && !pathname.split('/').some((segment) => UNSAFE_SEGMENT.test(segment));
}

async function request<T>(method: Method, path: string, options: RequestOptions = {}): Promise<T> {
  if (!isSafeApiPath(path)) throw notFound();
  const headers: Record<string, string> = await forwardedRequestHeaders();
  if (!options.anonymous) {
    const token = await readAccessToken();
    if (!token) redirect('/login');
    headers.authorization = `Bearer ${token}`;
  }
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.shareToken) headers[SHARE_TOKEN_HEADER] = options.shareToken;

  const url = new URL(`${serverConfig.apiUrl}/api/v1${path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
    });
  } catch {
    throw networkError();
  }

  try {
    return await parseApiResponse<T>(response);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && !options.anonymous) redirect('/login');
    throw error;
  }
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('POST', path, { ...options, body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PUT', path, { ...options, body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PATCH', path, { ...options, body }),
  delete: <T>(path: string, options?: RequestOptions) => request<T>('DELETE', path, options),
};
