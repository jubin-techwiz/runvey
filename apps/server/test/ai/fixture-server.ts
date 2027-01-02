import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Recorded = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary fields of the recorded JSON
  body: any;
};
export type Handler = (req: Recorded, res: ServerResponse) => void;

// A local HTTP server that records each request and answers with the handler. No network.
export async function startFixture(handler: Handler) {
  const requests: Recorded[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      const rec = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: raw ? JSON.parse(raw) : undefined,
      };
      requests.push(rec);
      handler(rec, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    requests,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

export const sse = (res: ServerResponse, events: { event?: string; data: unknown }[]) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const e of events) {
    res.write(`${e.event ? `event: ${e.event}\n` : ''}data: ${JSON.stringify(e.data)}\n\n`);
  }
  res.end();
};

// Anthropic's stream for a reply made of text blocks (and fallback blocks between them).
export function anthropicEvents(
  blocks: ({ text: string } | { fallback: true })[],
  opts: { stop?: string; usage?: Record<string, number> } = {},
) {
  const ev = (event: string, data: Record<string, unknown>) => ({
    event,
    data: { type: event, ...data },
  });
  const out = [
    ev('message_start', {
      message: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-5-5',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1, ...opts.usage },
      },
    }),
  ];
  blocks.forEach((b, index) => {
    if ('fallback' in b) {
      out.push(
        ev('content_block_start', {
          index,
          content_block: {
            type: 'fallback',
            from: { model: 'claude-opus-5-5' },
            to: { model: 'claude-opus-4-8' },
          },
        }),
      );
    } else {
      out.push(ev('content_block_start', { index, content_block: { type: 'text', text: '' } }));
      for (const part of b.text.match(/.{1,4}/gs) ?? []) {
        out.push(ev('content_block_delta', { index, delta: { type: 'text_delta', text: part } }));
      }
    }
    out.push(ev('content_block_stop', { index }));
  });
  out.push(
    ev('message_delta', {
      delta: { stop_reason: opts.stop ?? 'end_turn', stop_sequence: null },
      usage: { output_tokens: 7 },
    }),
  );
  out.push(ev('message_stop', {}));
  return out;
}

// OpenAI's chat-completion chunks for a reply, then a usage chunk and [DONE].
export function openaiChunks(parts: string[], finish = 'stop') {
  const chunk = (delta: Record<string, unknown>, finish_reason: string | null) => ({
    data: {
      id: 'c1',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'm',
      choices: [{ index: 0, delta, finish_reason }],
    },
  });
  return [
    chunk({ role: 'assistant', content: '' }, null),
    ...parts.map((p) => chunk({ content: p }, null)),
    chunk({}, finish),
    {
      data: {
        id: 'c1',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'm',
        choices: [],
        usage: {
          prompt_tokens: 12,
          completion_tokens: 3,
          total_tokens: 15,
          prompt_tokens_details: { cached_tokens: 4 },
        },
      },
    },
  ];
}
