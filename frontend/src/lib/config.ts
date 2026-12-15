import 'server-only';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

export const serverConfig = {
  get apiUrl(): string {
    return required('API_INTERNAL_URL').replace(/\/$/, '');
  },
  get collabUrl(): string {
    return required('COLLAB_PUBLIC_URL').replace(/\/$/, '');
  },
  get frontendUrl(): string {
    return required('FRONTEND_URL').replace(/\/$/, '');
  },
  /** Sent as x-internal-secret on server-side API calls; distinct from the revalidation secret. */
  get internalApiSecret(): string {
    return required('INTERNAL_API_SECRET');
  },
  get secureCookies(): boolean {
    return this.frontendUrl.startsWith('https://');
  },
};
