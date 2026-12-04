import { AutoRouter } from 'itty-router';
import { get } from '@spinframework/spin-variables';

const router = AutoRouter();

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

function backendBase() {
  const raw = get('backend_base_url') || 'http://127.0.0.1:18080';
  return raw.replace(/\/$/, '');
}

async function proxyRequest(request) {
  const url = new URL(request.url);
  const target = `${backendBase()}${url.pathname}${url.search}`;

  const headers = new Headers();
  for (const [key, value] of request.headers.entries()) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) {
      headers.set(key, value);
    }
  }
  headers.set('x-forwarded-host', url.host);
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''));

  const init = {
    method: request.method,
    headers,
    redirect: 'manual',
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: 'api_proxy_upstream_unreachable',
        target,
        detail: String(error),
      }),
      {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }

  const responseHeaders = new Headers();
  for (const [key, value] of upstream.headers.entries()) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) {
      responseHeaders.set(key, value);
    }
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

router.all('*', (request) => proxyRequest(request));

addEventListener('fetch', (event) => {
  event.respondWith(router.fetch(event.request));
});
