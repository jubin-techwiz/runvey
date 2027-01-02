import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type Received = { event: string; body: Record<string, unknown> };

// A local stand-in for Slack or a team's webhook: keeps every JSON body it is sent.
export async function startWebhookReceiver(): Promise<{
  url: string;
  received: Received[];
  close: () => Promise<void>;
}> {
  const received: Received[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString();
    });
    req.on('end', () => {
      try {
        const body = JSON.parse(raw) as Record<string, unknown>;
        received.push({ event: String(body.event ?? ''), body });
      } catch {
        received.push({ event: 'unparsable', body: {} });
      }
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/hook`,
    received,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
