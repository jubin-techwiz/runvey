import http from 'node:http';
import type { AddressInfo } from 'node:net';

// A local webhook endpoint for alert tests. Every request is kept; `answer` decides the reply to
// each one in turn (default 200), so a test can script "503, 503, 200" or a redirect.
export type Received = { path: string; headers: http.IncomingHttpHeaders; body: unknown };
export type Reply = { status: number; headers?: Record<string, string> } | 'hang';

export type WebhookReceiver = {
  url: (path?: string) => string;
  received: Received[];
  answer: (...replies: Reply[]) => void;
  close: () => Promise<void>;
};

export async function startWebhookReceiver(): Promise<WebhookReceiver> {
  const received: Received[] = [];
  let replies: Reply[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // kept as text
    }
    received.push({ path: req.url ?? '', headers: req.headers, body });
    const reply = replies.shift() ?? { status: 200 };
    if (reply === 'hang') return;
    res.writeHead(reply.status, reply.headers ?? {}).end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: (path = '/hook') => `http://127.0.0.1:${port}${path}`,
    received,
    answer: (...next) => {
      replies = next;
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
