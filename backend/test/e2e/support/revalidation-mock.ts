import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RevalidationCall {
  slug: string;
  secret: string | undefined;
  receivedAt: number;
}

export interface RevalidationMock {
  url: string;
  calls: RevalidationCall[];
  close(): Promise<void>;
}

export async function startRevalidationMock(): Promise<RevalidationMock> {
  const calls: RevalidationCall[] = [];
  const server: Server = createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/api/revalidate') {
      res.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { slug: string };
      const secret = req.headers['x-revalidate-secret'];
      calls.push({ slug: body.slug, secret: Array.isArray(secret) ? secret[0] : secret, receivedAt: Date.now() });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ revalidated: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
