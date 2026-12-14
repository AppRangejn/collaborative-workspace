import { randomUUID } from 'node:crypto';
import type { HttpClient } from './http-client.js';

export interface TestUser {
  id: string;
  email: string;
  name: string;
  token: string;
  http: HttpClient;
}

interface AuthResponse {
  accessToken: string;
  user: { id: string; email: string; name: string };
}

let clientCounter = 0;

export function nextClientAddress(): string {
  clientCounter += 1;
  return `10.${(clientCounter >> 16) & 255}.${(clientCounter >> 8) & 255}.${clientCounter & 255}`;
}

export async function registerUser(http: HttpClient, name: string): Promise<TestUser> {
  const email = `${name.toLowerCase()}-${randomUUID()}@e2e.test`;
  const response = await http.withHeaders({ 'x-forwarded-for': nextClientAddress() }).post<AuthResponse>('/auth/register', { email, password: 'correct-horse-battery', name });
  if (response.status !== 201) throw new Error(`register failed: ${response.status} ${JSON.stringify(response.body)}`);
  return {
    id: response.body.user.id,
    email: response.body.user.email,
    name,
    token: response.body.accessToken,
    http: http.withToken(response.body.accessToken),
  };
}
