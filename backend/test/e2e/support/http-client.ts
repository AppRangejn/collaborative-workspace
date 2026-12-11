export interface HttpResponse<T> {
  status: number;
  body: T;
}

export interface ApiError {
  statusCode: number;
  code: string;
  message: string | string[];
  details?: Record<string, unknown>;
  correlationId: string;
}

export class HttpClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token?: string,
    private readonly shareToken?: string,
  ) {}

  withToken(token: string): HttpClient {
    return new HttpClient(this.baseUrl, token, this.shareToken);
  }

  withShareToken(shareToken: string): HttpClient {
    return new HttpClient(this.baseUrl, this.token, shareToken);
  }

  get<T>(path: string): Promise<HttpResponse<T>> {
    return this.request<T>('GET', path);
  }

  post<T>(path: string, body?: unknown): Promise<HttpResponse<T>> {
    return this.request<T>('POST', path, body);
  }

  put<T>(path: string, body?: unknown): Promise<HttpResponse<T>> {
    return this.request<T>('PUT', path, body);
  }

  patch<T>(path: string, body?: unknown): Promise<HttpResponse<T>> {
    return this.request<T>('PATCH', path, body);
  }

  delete<T>(path: string): Promise<HttpResponse<T>> {
    return this.request<T>('DELETE', path);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<HttpResponse<T>> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (this.shareToken) headers['x-share-token'] = this.shareToken;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : undefined) as T };
  }
}
