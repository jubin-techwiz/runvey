import type { AiModelInfo } from '@runvey/contracts';
import { useId, useMemo, useState } from 'react';
import { Input } from '@/ui/input.tsx';

// A long list (OpenRouter lists hundreds) shows this many at a time; the filter narrows it.
const SHOWN = 100;

const tokens = (n: number) =>
  n >= 1_000_000 ? `${Number((n / 1_000_000).toFixed(1))}M` : `${Math.round(n / 1000)}K`;
const dollars = (n: number) =>
  `$${n >= 0.01 || n === 0 ? Number(n.toFixed(2)) : Number(n.toFixed(4))}`;

// "1M context · 128K out · Text, image · Structured output · $5 in · $25 out per 1M tokens";
// only what the provider reports.
export function describeModel(m: AiModelInfo): string {
  const inputs = m.inputs.join(', ');
  const price =
    m.price === null
      ? null
      : m.price === 'free'
        ? 'Free'
        : m.price === 'paid'
          ? 'Paid'
          : `${dollars(m.price.inputPerMTok)} in · ${dollars(m.price.outputPerMTok)} out per 1M tokens`;
  const parts = [
    m.contextWindow ? `${tokens(m.contextWindow)} context` : null,
    m.maxOutput ? `${tokens(m.maxOutput)} out` : null,
    inputs ? inputs.charAt(0).toUpperCase() + inputs.slice(1) : null,
    m.structuredOutput === true
      ? 'Structured output'
      : m.structuredOutput === false
        ? 'No structured output'
        : null,
    m.details,
    price,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'The provider lists no details for this model.';
}

// The models a provider lists, to pick one; the Model field keeps any id typed by hand.
export function ModelPicker({
  models,
  providerLabel,
  value,
  onPick,
}: {
  models: AiModelInfo[];
  providerLabel: string;
  value: string;
  onPick: (id: string) => void;
}) {
  const name = useId();
  const filterId = useId();
  const [filter, setFilter] = useState('');
  // Embedding, image and audio models can't answer; a model of unknown kind is offered.
  const chat = useMemo(() => models.filter((m) => m.kind === null || m.kind === 'chat'), [models]);
  const hidden = models.length - chat.length;
  const matching = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q
      ? chat.filter((m) => m.id.toLowerCase().includes(q) || m.name?.toLowerCase().includes(q))
      : chat;
  }, [chat, filter]);

  if (chat.length === 0)
    return (
      <p className="text-sm text-muted-text">
        {providerLabel} lists no {models.length ? 'models that can chat' : 'models'}. Type the
        model's id in Model.
      </p>
    );
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium text-text">Models from {providerLabel}</legend>
      <div className="grid gap-1.5 text-sm">
        <label htmlFor={filterId} className="text-muted-text">
          Filter models
        </label>
        <Input
          id={filterId}
          type="search"
          autoComplete="off"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className="grid max-h-72 gap-1 overflow-y-auto rounded-md border border-border p-1">
        {matching.slice(0, SHOWN).map((m) => (
          <label
            key={m.id}
            className="flex cursor-pointer items-start gap-2 rounded-md p-2 text-sm hover:bg-accent"
          >
            <input
              type="radio"
              name={name}
              className="mt-1 size-4 accent-primary"
              checked={value === m.id}
              onChange={() => onPick(m.id)}
            />
            <span className="grid min-w-0 gap-0.5">
              <span className="font-medium text-text">{m.name ?? m.id}</span>
              {m.name ? (
                <span className="break-all font-mono text-xs text-muted-text">{m.id}</span>
              ) : null}
              <span className="text-xs text-muted-text">{describeModel(m)}</span>
            </span>
          </label>
        ))}
        {matching.length === 0 ? (
          <p className="p-2 text-sm text-muted-text">No model matches "{filter.trim()}".</p>
        ) : null}
      </div>
      {hidden > 0 ? (
        <p className="text-xs text-muted-text">
          {hidden === 1
            ? "1 model that can't chat is hidden."
            : `${hidden} models that can't chat are hidden.`}
        </p>
      ) : null}
      {matching.length > SHOWN ? (
        <p className="text-xs text-muted-text">
          Showing {SHOWN} of {matching.length}. Type to narrow the list.
        </p>
      ) : null}
    </fieldset>
  );
}
