import type {
  AiConversation,
  AiConversationDetail,
  ChatEvent,
  ChatRequest,
} from '@runvey/contracts';
import type { Db } from '../db/client.ts';
import { notFound } from '../errors.ts';
import {
  AiConversationRepository,
  type AiConversationRow,
  type AiMessageRow,
} from '../repositories/ai-conversation-repository.ts';
import { subjectSummary } from './contexts/subject.ts';
import { untrusted } from './delimit.ts';
import { aiMessage } from './errors.ts';
import { CHAT_PROMPT } from './prompts/chat.ts';
import { AiCallError, type AiCallResult } from './providers/types.ts';
import { type AiRunner, MAX_TOKENS, type PreparedCall } from './run-ai.ts';

const TITLE_CHARS = 60;
const NOT_FOUND = 'No such conversation.';

export type ChatTurn = {
  prepared: PreparedCall;
  workspaceId: string;
  userId: string;
  conversation: AiConversationRow;
  history: { role: 'user' | 'assistant'; content: string }[];
  // The new user turn as sent: this turn's page context (rebuilt every turn), then the message.
  prompt: string;
};

const toConversation = (c: AiConversationRow): AiConversation => ({
  id: c.id,
  title: c.title,
  ...(c.subjectKind && c.subjectId
    ? { subject: { kind: c.subjectKind as never, id: c.subjectId } }
    : {}),
  updatedAt: c.updatedAt.toISOString(),
});
const toMessage = (m: AiMessageRow) => ({
  id: m.id,
  role: m.role,
  content: m.content,
  partial: m.partial,
  createdAt: m.createdAt.toISOString(),
});

// The ✦ panel's assistant. Each turn is gated and redacted like every AI call; what is stored is
// the redacted text, never the page context. Conversations are private to their author.
export class ChatService {
  private readonly runner: AiRunner;
  private readonly db: Db;
  private readonly conversations: AiConversationRepository;

  constructor(deps: { db: Db; runner: AiRunner }) {
    this.db = deps.db;
    this.runner = deps.runner;
    this.conversations = new AiConversationRepository(deps.db);
  }

  // Everything that can fail with a plain HTTP error, before the stream starts.
  async open(workspaceId: string, userId: string, req: ChatRequest): Promise<ChatTurn> {
    const prepared = await this.runner.prepare(workspaceId, CHAT_PROMPT);
    const message = prepared.redact(req.message);
    let conversation: AiConversationRow;
    let history: ChatTurn['history'] = [];
    if (req.conversationId) {
      const found = await this.conversations.get(req.conversationId, userId);
      if (!found || found.workspaceId !== workspaceId) throw notFound(NOT_FOUND);
      conversation = found;
      history = found.messages.map((m) => ({ role: m.role, content: m.content }));
    } else {
      conversation = await this.conversations.create({
        workspaceId,
        userId,
        subjectKind: req.subject?.kind ?? null,
        subjectId: req.subject?.id ?? null,
        title: message.slice(0, TITLE_CHARS),
      });
    }
    const stored =
      conversation.subjectKind && conversation.subjectId
        ? { kind: conversation.subjectKind as never, id: conversation.subjectId }
        : undefined;
    const subject = req.subject === null ? undefined : (req.subject ?? stored);
    const page = subject
      ? prepared.redact(untrusted('page', await subjectSummary({ db: this.db }, subject)))
      : '';
    await this.conversations.appendMessage(conversation.id, {
      role: 'user',
      content: message,
      partial: false,
    });
    return {
      prepared,
      workspaceId,
      userId,
      conversation,
      history,
      prompt: page ? `${page}\n\n${message}` : message,
    };
  }

  // Streams the answer. A cut stream keeps what arrived (partial), then reports the error.
  async stream(turn: ChatTurn, signal: AbortSignal, emit: (e: ChatEvent) => void): Promise<void> {
    const { prepared } = turn;
    const call = {
      workspaceId: turn.workspaceId,
      userId: turn.userId,
      feature: 'chat' as const,
      providerId: prepared.providerId,
      model: prepared.model,
    };
    const startedAt = performance.now();
    let text = '';
    let done: AiCallResult | undefined;
    try {
      for await (const ev of prepared.client.stream({
        model: prepared.model,
        system: prepared.system,
        messages: [...turn.history, { role: 'user', content: turn.prompt }],
        effort: 'low',
        maxTokens: MAX_TOKENS.chat,
        feature: 'chat',
        signal,
      })) {
        if ('delta' in ev) {
          text += ev.delta;
          emit({ event: 'delta', data: { text: ev.delta } });
        } else done = ev.done;
      }
      const result = done ?? { text, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
      const usage = { inputTokens: result.inputTokens, outputTokens: result.outputTokens };
      const saved = await this.conversations.appendMessage(turn.conversation.id, {
        role: 'assistant',
        content: prepared.redact(result.text || text),
        partial: false,
        usage,
      });
      await this.runner.record(call, 'ok', startedAt, result);
      emit({
        event: 'done',
        data: { conversationId: turn.conversation.id, messageId: saved.id, usage },
      });
    } catch (err) {
      if (text) {
        await this.conversations.appendMessage(turn.conversation.id, {
          role: 'assistant',
          content: prepared.redact(text),
          partial: true,
        });
      }
      if (err instanceof AiCallError) {
        await this.runner.record(call, err.code, startedAt);
        emit({
          event: 'error',
          data: { code: err.code, message: aiMessage(err.code, err.status) },
        });
        return;
      }
      if (signal.aborted) {
        await this.runner.record(call, 'cancelled', startedAt);
        return;
      }
      throw err;
    }
  }

  async list(workspaceId: string, userId: string): Promise<AiConversation[]> {
    return (await this.conversations.list(workspaceId, userId)).map(toConversation);
  }

  async get(workspaceId: string, userId: string, id: string): Promise<AiConversationDetail> {
    const found = await this.conversations.get(id, userId);
    if (!found || found.workspaceId !== workspaceId) throw notFound(NOT_FOUND);
    return { ...toConversation(found), messages: found.messages.map(toMessage) };
  }

  async delete(workspaceId: string, userId: string, id: string): Promise<void> {
    const found = await this.conversations.get(id, userId);
    if (!found || found.workspaceId !== workspaceId) throw notFound(NOT_FOUND);
    await this.conversations.delete(id, userId);
  }

  async deleteAll(workspaceId: string, userId: string): Promise<void> {
    await this.conversations.deleteAll(workspaceId, userId);
  }
}
