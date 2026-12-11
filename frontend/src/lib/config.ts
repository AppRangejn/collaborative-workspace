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
  get revalidateSecret(): string {
    return required('FRONTEND_REVALIDATE_SECRET');
  },
  get secureCookies(): boolean {
    return this.frontendUrl.startsWith('https://');
  },
};
