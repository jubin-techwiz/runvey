import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '@/test/fake-api.ts';
import { LIVE, STAGING } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';
import { runDetail, runStep } from '@/test/run-fixtures.ts';

afterEach(() => localStorage.clear());

const main = () => screen.getByRole('main');
const side = (scope: HTMLElement, name: 'Left' | 'Right') => within(scope).getByLabelText(name);

const PAY = runStep({
  index: 2,
  stepId: 's3',
  name: 'Pay',
  status: 'failed',
  request: { method: 'POST', url: 'https://staging.example.com/payments', headers: {} },
  response: {
    status: 402,
    statusText: 'Payment Required',
    headers: { 'content-type': 'application/json' },
    body: '{"error":"card_declined"}',
    bodyEncoding: 'text',
    sizeBytes: 25,
    truncated: false,
    durationMs: 600,
  },
});

async function typeSide(name: 'Left' | 'Right', text: string) {
  const box = side(main(), name);
  await userEvent.clear(box);
  // user-event reads { and [ as key names; paste sends the text as is.
  box.focus();
  await userEvent.paste(text);
}

describe('Diff Studio', () => {
  it('Compare… on a run response opens Diff with the left side filled', async () => {
    installFakeApi({
      'GET /api/environments': () => ({ body: { environments: [STAGING, LIVE] } }),
      'GET /api/runs/r48': () => ({ body: runDetail({}, [runStep(), PAY]) }),
    });
    await renderApp('/runs/r48');
    const step = await within(main()).findByRole('region', { name: 'Step 3 · Pay' });
    const u = userEvent.setup();
    await u.click(within(step).getByRole('tab', { name: 'Response' }));
    await u.click(within(step).getByRole('button', { name: 'Compare…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Diff Studio' });
    expect(await within(dialog).findByLabelText('Left')).toHaveValue(
      '{\n  "error": "card_declined"\n}',
    );
    expect(within(dialog).getByText('Step 3 · Pay · response')).toBeInTheDocument();
    expect(side(dialog, 'Right')).toHaveValue('');
  });

  it('JSON mode counts the changes and Structural lists them by path', async () => {
    installFakeApi();
    await renderApp('/tools/diff-studio');
    await within(main()).findByLabelText('Left');
    await typeSide('Left', '{"total":19.00,"items":[1]}');
    await typeSide('Right', '{"items":[1],"total":17.10,"discount":"SPRING10"}');
    const u = userEvent.setup();
    await u.click(within(main()).getByRole('button', { name: 'Format both' }));
    expect(within(main()).getByText('2 changes · 1 added')).toBeInTheDocument();
    await u.click(within(main()).getByRole('button', { name: 'Structural' }));
    const list = within(main()).getByRole('list', { name: 'Differences' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      '$.totalChanged19.00→17.10',
      '$.discountAdded"SPRING10"',
    ]);
  });

  it('Repair then Discard leaves the text', async () => {
    installFakeApi();
    await renderApp('/tools/diff-studio');
    await within(main()).findByLabelText('Left');
    await typeSide('Left', '{"a":1}');
    const broken = "{'a': 1,}";
    await typeSide('Right', broken);
    expect(within(main()).getByText(/^Right: Line 1, column 2/)).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(within(main()).getByRole('button', { name: 'Repair right side' }));
    const found = within(main()).getByRole('status', { name: 'Repair' });
    expect(
      within(found).getByText('Repair found 2 problems in the right side'),
    ).toBeInTheDocument();
    expect(
      within(found).getByText('Line 1: single quotes changed to double quotes'),
    ).toBeInTheDocument();
    expect(
      within(found).getByText('Repaired in your browser. Nothing was sent.'),
    ).toBeInTheDocument();
    expect(within(main()).getByLabelText('After')).toHaveValue('{"a": 1}');
    await u.click(within(main()).getByRole('button', { name: 'Discard' }));
    expect(within(main()).queryByRole('status', { name: 'Repair' })).toBeNull();
    expect(side(main(), 'Right')).toHaveValue(broken);
    await u.click(within(main()).getByRole('button', { name: 'Repair right side' }));
    await u.click(within(main()).getByRole('button', { name: 'Apply' }));
    expect(side(main(), 'Right')).toHaveValue('{\n  "a": 1\n}');
    expect(within(main()).getByText('No differences')).toBeInTheDocument();
  });

  it('plain text is refused with the exact message', async () => {
    installFakeApi();
    await renderApp('/tools/diff-studio');
    await within(main()).findByLabelText('Left');
    await typeSide('Left', 'The cart total is wrong');
    await userEvent.click(within(main()).getByRole('button', { name: 'Repair left side' }));
    expect(within(main()).getByRole('alert')).toHaveTextContent("This doesn't look like JSON.");
    expect(side(main(), 'Left')).toHaveValue('The cart total is wrong');
  });

  it('switching modes keeps both sides', async () => {
    installFakeApi();
    await renderApp('/tools/diff-studio');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Text' }));
    await typeSide('Left', 'first line\nsecond');
    await typeSide('Right', 'first line\nthird');
    await u.click(within(main()).getByRole('button', { name: 'JSON' }));
    await u.click(within(main()).getByRole('button', { name: 'Structural' }));
    await u.click(within(main()).getByRole('button', { name: 'Text' }));
    expect(side(main(), 'Left')).toHaveValue('first line\nsecond');
    expect(side(main(), 'Right')).toHaveValue('first line\nthird');
  });

  it('Clear empties both sides', async () => {
    installFakeApi();
    await renderApp('/tools/diff-studio');
    await within(main()).findByLabelText('Left');
    await typeSide('Left', 'x');
    await userEvent.click(within(main()).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(side(main(), 'Left')).toHaveValue(''));
  });
});
