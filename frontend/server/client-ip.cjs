'use strict';

/*
 * Preloaded with `node --require` (dev, start, Docker, CI) before Next.js creates its HTTP server.
 *
 * Next.js only fills `x-forwarded-for` when the header is missing (`??= socket.remoteAddress`), so a value sent
 * by the browser reaches our server-side code unchanged. Next forwards that header to the API, and the API
 * trusts the Next.js container (TRUST_PROXY=uniquelocal), so without this hook any client could pick its own IP
 * and dodge per-IP rate limits (register, login, anonymous endpoints).
 *
 * The hook replaces the header with a single address computed from the TCP peer and the number of reverse
 * proxies in front of Next.js that append to `x-forwarded-for` (TRUSTED_PROXY_HOPS, default 0):
 *   chain = [...x-forwarded-for entries, socket address]; client = chain[length - 1 - hops].
 * With 0 hops the client-supplied header is ignored entirely.
 */

const http = require('node:http');

function trustedHops() {
  const value = Number(process.env.TRUSTED_PROXY_HOPS ?? 0);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

function clientIp(forwardedFor, remoteAddress, hops) {
  const header = Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor ?? '';
  const forwarded = hops > 0 ? header.split(',').map((entry) => entry.trim()).filter(Boolean) : [];
  const chain = [...forwarded, remoteAddress ?? ''];
  return chain[Math.max(chain.length - 1 - hops, 0)] || remoteAddress || '';
}

const originalEmit = http.Server.prototype.emit;
http.Server.prototype.emit = function emitWithClientIp(event, request, ...rest) {
  if ((event === 'request' || event === 'upgrade') && request && request.headers) {
    const ip = clientIp(request.headers['x-forwarded-for'], request.socket && request.socket.remoteAddress, trustedHops());
    if (ip) request.headers['x-forwarded-for'] = ip;
    else delete request.headers['x-forwarded-for'];
  }
  return originalEmit.call(this, event, request, ...rest);
};

module.exports = { clientIp };
