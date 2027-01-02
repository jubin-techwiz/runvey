import {
  ChatRequest,
  HelpAskRequest,
  type OkResponse,
  UpdateWorkspaceAiSettingsRequest,
} from '@runvey/contracts';
import { type NextFunction, type Request, type Response, Router } from 'express';
import type { ChatService } from '../ai/chat.ts';
import { toHttpError, type WarnLogger } from '../ai/errors.ts';
import { requireSignedIn } from '../auth/middleware.ts';
import { requireWorkspace } from '../context/request-context.ts';
import type { HelpAskService } from '../help/help-ask.ts';
import { parseBody } from '../middleware/validate.ts';
import type { AiSettingsService } from '../services/ai-settings-service.ts';

// AI in the request's workspace: whether it is available, its switch, and this month's usage.
export function aiWorkspaceRouter(deps: {
  ai: AiSettingsService;
  chat: ChatService;
  helpAsk: HelpAskService;
  logger?: WarnLogger | undefined;
}): Router {
  const { ai } = deps;
  const router = Router();
  const ws = () => requireWorkspace().workspaceId;

  router.get('/ai/status', async (_req, res) => {
    res.json(await ai.status(ws()));
  });

  router.get('/ai/settings', async (_req, res) => {
    res.json(await ai.workspaceSettings(ws()));
  });

  router.patch('/ai/settings', async (req, res) => {
    const { enabled } = parseBody(UpdateWorkspaceAiSettingsRequest, req.body);
    res.json(await ai.setEnabled(ws(), enabled));
  });

  router.get('/ai/usage', async (_req, res) => {
    res.json(await ai.usage(ws()));
  });

  // The assistant, streamed as server-sent events (fetch, not EventSource: this is a POST).
  router.post('/ai/chat', async (req, res) => {
    const body = parseBody(ChatRequest, req.body);
    const userId = requireSignedIn(res).user.id;
    const turn = await deps.chat.open(ws(), userId, body);
    await streamEvents(res, (signal, emit) => deps.chat.stream(turn, signal, emit));
  });

  // Ask AI in the Help mode: answers only from the help articles, streamed the same way.
  router.post('/ai/help/ask', async (req, res) => {
    const body = parseBody(HelpAskRequest, req.body);
    const userId = requireSignedIn(res).user.id;
    const turn = await deps.helpAsk.open(ws(), userId, body);
    await streamEvents(res, (signal, emit) => deps.helpAsk.stream(turn, signal, emit));
  });

  const ok: OkResponse = { ok: true };
  const me = (res: Response) => requireSignedIn(res).user.id;
  const idOf = (req: Request) => (typeof req.params.id === 'string' ? req.params.id : '');

  router.get('/ai/conversations', async (_req, res) => {
    res.json({ conversations: await deps.chat.list(ws(), me(res)) });
  });

  router.delete('/ai/conversations', async (_req, res) => {
    await deps.chat.deleteAll(ws(), me(res));
    res.json(ok);
  });

  router.get('/ai/conversations/:id', async (req, res) => {
    res.json(await deps.chat.get(ws(), me(res), idOf(req)));
  });

  router.delete('/ai/conversations/:id', async (req, res) => {
    await deps.chat.delete(ws(), me(res), idOf(req));
    res.json(ok);
  });

  router.use((err: unknown, _req: Request, _res: Response, next: NextFunction) => {
    next(toHttpError(err, { logger: deps.logger }));
  });
  return router;
}

type SseEvent = { event: string; data: unknown };

// Server-sent events over a POST. The call is aborted when the client goes away (res, not req: a
// request's close fires once its body is read).
async function streamEvents<E extends SseEvent>(
  res: Response,
  run: (signal: AbortSignal, emit: (e: E) => void) => Promise<void>,
): Promise<void> {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  await run(controller.signal, (e) => {
    if (!res.writableEnded) res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
  });
  res.end();
}
