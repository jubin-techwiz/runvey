import type { z } from 'zod';

// The JSON in a model's answer: a fenced block if there is one, else the outermost {...}.
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n?```/i.exec(text);
  let candidate = (fenced?.[1] ?? text).trim();
  if (!candidate.startsWith('{')) {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) candidate = candidate.slice(start, end + 1);
  }
  return JSON.parse(candidate);
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; problem: string };

// Parses and validates an answer; the problem text is what the repair retry tells the model.
export function parseAnswer<T>(text: string, schema: z.ZodType<T>): Parsed<T> {
  let json: unknown;
  try {
    json = extractJson(text);
  } catch {
    return { ok: false, problem: 'The answer was not valid JSON.' };
  }
  const result = schema.safeParse(json);
  if (result.success) return { ok: true, value: result.data };
  const problem = result.error.issues
    .slice(0, 20)
    .map((i) => `- ${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('\n');
  return { ok: false, problem };
}
