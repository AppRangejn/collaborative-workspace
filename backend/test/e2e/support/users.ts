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

export async function registerUser(http: HttpClient, name: string): Promise<TestUser> {
  const email = `${name.toLowerCase()}-${randomUUID()}@e2e.test`;
  const response = await http.post<AuthResponse>('/auth/register', { email, password: 'correct-horse-battery', name });
  if (response.status !== 201) throw new Error(`register failed: ${response.status} ${JSON.stringify(response.body)}`);
  return {
    id: response.body.user.id,
    email: response.body.user.email,
    name,
    token: response.body.accessToken,
    http: http.withToken(response.body.accessToken),
  };
}
