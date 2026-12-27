import type { TransformOperation, WorkflowStep } from '@runvey/contracts';
import { evaluateJsExpression } from '../../security/js-sandbox.ts';
import { findUnresolved, interpolateString, unresolvedWarning } from '../../util/interpolate.ts';
import { type Extracted, runExtracts } from '../extracts.ts';
import { asText } from '../jsonpath.ts';
import { newStep } from '../new-step.ts';
import type { RunContext } from '../run-context.ts';
import type { StepHandler } from '../step-registry.ts';

type TransformStep = Extract<WorkflowStep, { type: 'transform' }>;

export const NOT_A_JWT = "This isn't a JWT (expected three parts).";
const JWT_NOT_JSON = "This JWT's payload isn't JSON.";
const NOT_JSON = "The input isn't valid JSON.";

class TransformError extends Error {}

// {{name}} references in a text.
const references = (text: string) =>
  [...text.matchAll(/\{\{\s*([\w.$-]+)\s*\}\}/g)].map((m) => m[1] as string);
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parse(text: string, error: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new TransformError(error);
  }
}

function decodeJwt(token: string): unknown {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[1]) throw new TransformError(NOT_A_JWT);
  // No signature check: this reads a token's claims, it doesn't trust them.
  return parse(Buffer.from(parts[1], 'base64url').toString('utf8'), JWT_NOT_JSON);
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

type Result = Extracted & { readsSecret: boolean };

async function apply(
  t: TransformOperation,
  step: TransformStep,
  scope: Record<string, string>,
  secrets: Set<string>,
): Promise<Result> {
  const fill = (text: string) => interpolateString(text, scope);
  const touches = (text: string) => references(text).some((n) => secrets.has(n));
  switch (t.op) {
    case 'set-variable':
      return {
        values: Object.fromEntries(t.variables.map((v) => [v.name, fill(v.value)])),
        warnings: [],
        readsSecret: t.variables.some((v) => touches(v.value)),
      };
    case 'jwt-decode':
      return {
        ...runExtracts(decodeJwt(fill(t.input)), step.extracts),
        readsSecret: touches(t.input),
      };
    case 'json-parse':
      return {
        ...runExtracts(parse(fill(t.input), NOT_JSON), step.extracts),
        readsSecret: touches(t.input),
      };
    case 'js-expr': {
      // The sandbox gets a secret only when the expression names it, so an expression that
      // doesn't can't read one (through vars or arguments) and its result stays plain.
      const named = [...secrets].filter((n) =>
        new RegExp(`(^|[^\\w$])${escapeRegExp(n)}($|[^\\w$])`).test(t.expression),
      );
      const given = Object.fromEntries(
        Object.entries(scope).filter(([n]) => !secrets.has(n) || named.includes(n)),
      );
      const result = await evaluateJsExpression(t.expression, given);
      const values = isPlainObject(result)
        ? Object.fromEntries(Object.entries(result).map(([k, v]) => [k, asText(v)]))
        : { result: asText(result) };
      return { values, warnings: [], readsSecret: named.length > 0 };
    }
  }
}

const textsOf = (t: TransformOperation): string[] =>
  t.op === 'set-variable' ? t.variables.map((v) => v.value) : t.op === 'js-expr' ? [] : [t.input];

export function transformStepHandler(): StepHandler<TransformStep> {
  return {
    type: 'transform',
    async run(step, ctx: RunContext, _io, index) {
      const who = { id: step.id, name: step.name, type: 'transform' as const };
      const scope = ctx.scope();
      const started = performance.now();
      const elapsed = () => Math.round(performance.now() - started);
      try {
        const out = await apply(step.transform, step, scope, ctx.secretScope());
        const warnings = [
          ...unresolvedWarning(findUnresolved(textsOf(step.transform), scope)),
          ...out.warnings,
        ];
        return {
          step: newStep(index, who, 'passed', {
            durationMs: elapsed(),
            extracted: out.values,
            warnings,
          }),
          extracted: out.values,
          ...(out.readsSecret ? { secret: Object.keys(out.values) } : {}),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          step: newStep(index, who, 'error', { durationMs: elapsed(), error: message }),
          extracted: {},
        };
      }
    },
  };
}
