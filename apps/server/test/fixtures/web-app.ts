import http from 'node:http';
import type { AddressInfo } from 'node:net';

// Pages for browser tests, served on 127.0.0.1. Later tasks add pages here; each is plain HTML so
// a test can read exactly what the page does.

export const METADATA = '169.254.169.254';

const page = (title: string, body: string, script = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>` +
  `<body>${body}${script ? `<script>${script}</script>` : ''}</body></html>`;

export const PAGES: Record<string, string> = {
  '/': page('Home', '<h1>Fixture shop</h1><a href="/form">Checkout</a>'),
  '/form': page(
    'Checkout',
    `<form action="/done" method="get">
       <label>Email <input name="email" type="email"></label>
       <label>Password <input name="password" type="password"></label>
       <button type="submit">Pay now</button>
     </form>`,
  ),
  '/done': page('Done', '<h1>Thank you for your order</h1><p data-test="order-no">A-10482</p>'),
  // Reaches for the cloud-metadata address in the ways a page can.
  '/fetch-metadata': page(
    'Fetch',
    '<p>fetch</p>',
    `window.result = fetch('http://${METADATA}/latest/meta-data/')
       .then((r) => 'status ' + r.status).catch(() => 'error');`,
  ),
  '/ws-metadata': page(
    'Socket',
    '<p>socket</p>',
    `window.result = new Promise((resolve) => {
       const ws = new WebSocket('ws://${METADATA}/socket');
       ws.onopen = () => resolve('open');
       ws.onerror = () => resolve('error');
       ws.onclose = () => resolve('closed');
     });`,
  ),
};

const REDIRECTS: Record<string, string> = {
  '/redirect-metadata': `http://${METADATA}/latest/meta-data/`,
};

export type WebApp = { url: string; hits: string[]; close(): Promise<void> };

export async function startWebApp(): Promise<WebApp> {
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    hits.push(`${req.method} ${req.url}`);
    const to = REDIRECTS[path];
    if (to) return res.writeHead(302, { location: to }).end();
    const html = PAGES[path];
    if (html === undefined) return res.writeHead(404, { 'content-type': 'text/plain' }).end('no');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    hits,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
