import { TestCase } from '@runvey/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAiAction } from '@/ai/use-ai-action.ts';
import { api } from '@/api/client.ts';
import { useCurrentWorkspaceId } from '@/api/queries.ts';
import { formErrorMessage } from '@/auth/form-errors.ts';
import { FormAlert } from '@/components/FormField.tsx';
import { Button } from '@/ui/button.tsx';
import { AiError, AiFooter, AiTag, AiThinking, AiWarnings } from './AiResultParts.tsx';
import { describeAssertion } from './SuggestAssertions.tsx';

const tests = (n: number) => `${n} ${n === 1 ? 'test' : 'tests'}`;

// "Generate tests" in the ✦ panel on an endpoint: draft test cases, each ticked or not. Nothing
// is created until Create.
export function GenerateTests({ apiId, operationId }: { apiId: string; operationId: string }) {
  const generate = useAiAction('generate-tests');
  const workspaceId = useCurrentWorkspaceId();
  const queryClient = useQueryClient();
  const [off, setOff] = useState<number[]>([]);
  const [made, setMade] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = (fresh = false) => {
    setOff([]);
    setMade(null);
    generate.run({ apiId, operationId }, { fresh });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: ask once per endpoint.
  useEffect(() => ask(), [apiId, operationId]);

  const drafts = generate.data?.proposal.drafts ?? [];
  const ticked = drafts.filter((_, i) => !off.includes(i));

  const create = async () => {
    setBusy(true);
    setFailure(null);
    let count = 0;
    try {
      for (const d of ticked) {
        await api('POST', '/test-cases', {
          schema: TestCase,
          body: { name: d.name, apiId, request: d.request, assertions: d.assertions },
          workspaceId,
        });
        count++;
      }
    } catch (err) {
      setFailure(formErrorMessage(err));
    } finally {
      setBusy(false);
      if (count) {
        setMade(count);
        void queryClient.invalidateQueries({ queryKey: ['tests', workspaceId] });
      }
    }
  };

  return (
    <section aria-label="Generate tests" className="grid gap-3 overflow-y-auto px-4 py-3">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold text-text">Generate tests</h3>
        <AiTag />
      </div>
      {generate.isPending ? <AiThinking onStop={generate.stop} /> : null}
      {generate.error ? <AiError error={generate.error} onRetry={() => ask(true)} /> : null}
      {generate.data && !generate.isPending ? (
        <>
          <p className="text-xs text-muted-text">
            From the endpoint's definition and its examples, around the tests it already has.
          </p>
          <fieldset className="grid gap-2" disabled={made !== null}>
            <legend className="sr-only">Tick the tests to create</legend>
            {drafts.map((d, i) => (
              <label
                key={d.name}
                className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-background p-2 text-sm"
              >
                <input
                  type="checkbox"
                  className="mt-1 size-4 accent-primary"
                  checked={!off.includes(i)}
                  onChange={(e) =>
                    setOff((o) => (e.target.checked ? o.filter((x) => x !== i) : [...o, i]))
                  }
                />
                <span className="grid gap-0.5">
                  <span className="font-medium text-text">{d.name}</span>
                  <span className="break-all font-mono text-xs text-muted-text">
                    {d.request.method} {d.request.url}
                  </span>
                  <span className="text-xs text-muted-text">
                    {d.assertions.map(describeAssertion).join(' · ')}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          {made === null ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={busy || ticked.length === 0} onClick={() => void create()}>
                Create {tests(ticked.length)}
              </Button>
              <span className="text-xs text-muted-text">Nothing is created until you click.</span>
              <Button variant="ghost" size="sm" onClick={() => ask(true)}>
                Ask again
              </Button>
            </div>
          ) : (
            <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
              <Check aria-hidden="true" className="size-4 text-success" />
              <span>Created {tests(made)}.</span>
              <Link to="/tests" className="font-medium text-primary underline">
                Open Tests
              </Link>
            </p>
          )}
          <FormAlert message={failure} />
          <AiWarnings warnings={generate.data.warnings} />
          <AiFooter data={generate.data} />
        </>
      ) : null}
    </section>
  );
}
