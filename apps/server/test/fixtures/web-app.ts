import http from 'node:http';
import type { AddressInfo } from 'node:net';

// Pages for browser tests, served on 127.0.0.1. Later tasks add pages here; each is plain HTML so
// a test can read exactly what the page does.

export const METADATA = '169.254.169.254';

const page = (title: string, body: string, script = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>` +
  `<body>${body}${script ? `<script>${script}</script>` : ''}</body></html>`;

// The centre of each control on /record, in the 1280×800 viewport.
export const RECORD_AT = {
  email: { x: 250, y: 116 },
  password: { x: 250, y: 176 },
  plan: { x: 250, y: 236 },
  go: { x: 250, y: 296 },
} as const;

// The centre of each control on /sign-in, in the 1280×800 viewport. Large, so a click through a
// scaled-down live view still lands on them.
export const SIGN_IN_AT = {
  email: { x: 300, y: 124 },
  password: { x: 300, y: 204 },
  signIn: { x: 300, y: 284 },
} as const;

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
  // Every kind of browser action has something to act on here.
  '/login': page(
    'Sign in',
    `<form id="login" onsubmit="event.preventDefault();
         const email = document.querySelector('#email').value;
         fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' },
           body: JSON.stringify({ email }) }).then(() => {
           document.querySelector('#out').textContent = 'Signed in as ' + email;
         })">
       <label>Email <input id="email" name="email" type="email"></label>
       <label>Password <input id="password" name="password" type="password"></label>
       <label>Plan <select id="plan"><option value="">Choose</option><option value="basic">Basic</option>
         <option value="pro">Pro plan</option></select></label>
       <label><input id="terms" type="checkbox"> I agree</label>
       <button id="sign-in" type="submit">Sign in</button>
     </form>
     <p id="out"></p>
     <iframe id="card" src="/card" title="Card details"></iframe>
     <button id="open-help" type="button" onclick="window.open('/help', '_blank')">Help</button>
     <button id="load" type="button" onclick="fetch('/api/slow').then((r) => r.json())
         .then((j) => { document.querySelector('#loaded').textContent = j.message; })">Load</button>
     <p id="loaded"></p>`,
  ),
  '/card': page('Card', '<label>Card number <input id="card-number"></label>'),
  '/help': page('Help centre', '<h1>Help centre</h1>'),
  // Fixed positions, so recorder tests can click by coordinates (see RECORD_AT).
  '/record': page(
    'Sign up',
    `<style>body { margin: 0 } .at { position: absolute; left: 100px; width: 300px; height: 32px }</style>
     <input id="email" name="email" type="email" class="at" style="top: 100px" aria-label="Email">
     <input id="password" name="password" type="password" class="at" style="top: 160px">
     <select id="plan" name="plan" class="at" style="top: 220px">
       <option value="">Choose</option><option value="basic">Basic</option><option value="pro">Pro</option>
     </select>
     <button id="go" type="button" class="at" style="top: 280px"
       onclick="document.querySelector('#out').textContent = 'Done'">Go</button>
     <p id="out" class="at" style="top: 340px"></p>`,
  ),
  // Signs in with a POST, then goes to /welcome with a long query string, as real sign-ins
  // often do (the live view must not grow with the address it shows). See SIGN_IN_AT.
  '/sign-in': page(
    'Sign in',
    `<style>body { margin: 0; font: 20px sans-serif } .at { position: absolute; left: 100px;
       width: 400px; height: 48px; box-sizing: border-box; font: inherit }</style>
     <form id="sign-in-form" onsubmit="event.preventDefault();
         fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' },
           body: JSON.stringify({ email: document.querySelector('#email').value }) })
           .then(() => { location.href = '/welcome?from=sign-in&amp;state=' + 'a1b2c3d4'.repeat(40); })">
       <input id="email" name="email" type="email" class="at" style="top: 100px" aria-label="Email">
       <input id="password" name="password" type="password" class="at" style="top: 180px"
         aria-label="Password">
       <button id="sign-in" data-test="sign-in" type="submit" class="at" style="top: 260px">Sign in</button>
     </form>`,
  ),
  '/welcome': page('Welcome', '<h1>Welcome back</h1>'),
  // The button lost its id; a recorded fallback still finds it.
  '/changed': page(
    'Changed',
    `<button class="pay" data-test="pay" type="button" onclick="this.textContent = 'Paid'">Pay</button>`,
  ),
  // Saving answers after 2.5 s: longer than a fallback's probe.
  '/slow-save': page(
    'Slow save',
    `<button data-test="save" type="button" onclick="fetch('/api/slower', { method: 'POST' })">Save</button>`,
  ),
  // The button appears 1.5 s after the page loads.
  '/late': page(
    'Late',
    '<main></main>',
    `setTimeout(() => {
       document.querySelector('main').innerHTML =
         '<button id="late" type="button" onclick="this.textContent = \\'Clicked\\'">Late</button>';
     }, 1500);`,
  ),
  // Each click counts, then posts to a route that never answers.
  '/hang': page(
    'Hang',
    `<button id="submit" type="button" onclick="window.clicks = (window.clicks || 0) + 1;
         document.querySelector('#count').textContent = String(window.clicks);
         fetch('/api/hang', { method: 'POST' })">Submit</button>
     <p id="count">0</p>`,
  ),
  // Never quiet: a long poll that's always open and a DOM that changes every 50 ms.
  '/long-poll': page(
    'Long poll',
    `<p id="tick"></p><button id="go" type="button" onclick="this.textContent = 'Went'">Go</button>`,
    `(function poll() { fetch('/api/hang').finally(poll); })();
     setInterval(() => { document.querySelector('#tick').textContent = String(Date.now()); }, 50);`,
  ),
  // Puts the token in the address in the page's console and in a request that echoes it.
  '/echo': page(
    'Echo',
    '<p>echo</p>',
    `const t = new URLSearchParams(location.search).get('t');
     console.log('token is ' + t);
     fetch('/api/echo?t=' + encodeURIComponent(t));`,
  ),
};

const REDIRECTS: Record<string, string> = {
  '/redirect-metadata': `http://${METADATA}/latest/meta-data/`,
};

export type WebApp = { url: string; hits: string[]; close(): Promise<void> };

export async function startWebApp(): Promise<WebApp> {
  const hits: string[] = [];
  let port = 0;
  const server = http.createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    hits.push(`${req.method} ${req.url}`);
    const query = new URL(req.url ?? '/', 'http://x').searchParams;
    const json = (body: unknown) =>
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (path === '/api/login') return json({ token: 'tok-ada-1001' });
    if (path === '/api/echo') return json({ echo: query.get('t') });
    if (path === '/set-cookie') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': 'session=abc123; Path=/; HttpOnly',
      });
      return res.end(page('Cookie', '<p>set</p>'));
    }
    if (path === '/whoami') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(page('Who', `<p id="who">${req.headers.cookie ?? 'nobody'}</p>`));
    }
    // To the same page under another host name: localhost instead of 127.0.0.1.
    if (path === '/to-other') {
      return res.writeHead(302, { location: `http://localhost:${port}/login` }).end();
    }
    if (path === '/api/slow') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"message":"Loaded"}');
      }, 300);
      return;
    }
    if (path === '/api/slower') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"saved":true}');
      }, 2500);
      return;
    }
    // Never answers; close() ends the connection.
    if (path === '/api/hang') return;
    const to = REDIRECTS[path];
    if (to) return res.writeHead(302, { location: to }).end();
    const html = PAGES[path];
    if (html === undefined) return res.writeHead(404, { 'content-type': 'text/plain' }).end('no');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}`;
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
