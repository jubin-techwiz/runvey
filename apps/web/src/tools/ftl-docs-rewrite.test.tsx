// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${…} here is FreeMarker syntax under test, not a JavaScript template.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeCall, installFakeApi } from '@/test/fake-api.ts';
import { preferTeamWorkspace, TEAM_WORKSPACE } from '@/test/fixtures.ts';
import { renderApp } from '@/test/render.tsx';

const main = () => screen.getByRole('main');
const OK_STATUS = {
  available: true,
  reason: 'ok',
  provider: { label: 'Claude', model: 'claude-opus-5-5' },
};

async function paste(label: string, text: string) {
  const box = await within(main()).findByLabelText(label);
  await userEvent.clear(box);
  box.focus();
  await userEvent.paste(text);
}

let created: Blob[] = [];
beforeEach(() => {
  created = [];
  URL.createObjectURL = vi.fn((b: Blob) => {
    created.push(b);
    return 'blob:fake';
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Content Rewriter', () => {
  it('rewrite shows the result and the data note', async () => {
    preferTeamWorkspace();
    const calls: FakeCall[] = [];
    installFakeApi({
      'GET /api/workspaces': () => ({ body: { workspaces: [TEAM_WORKSPACE] } }),
      'GET /api/ai/status': () => ({ body: OK_STATUS }),
      'POST /api/ai/tools/rewrite': (call) => {
        calls.push(call);
        return { body: { text: 'Hello there, friend.' } };
      },
    });
    await renderApp('/tools/content-rewriter');
    expect(
      await within(main()).findByText(
        "Your text is sent to this workspace's AI provider to rewrite it. Runvey doesn't keep it.",
      ),
    ).toBeInTheDocument();
    await paste('Text', 'hi');
    const u = userEvent.setup();
    await u.selectOptions(within(main()).getByRole('combobox', { name: 'Tone' }), 'friendly');
    await u.click(within(main()).getByRole('button', { name: 'Rewrite' }));
    const result = await within(main()).findByRole('region', { name: 'Rewritten' });
    expect(within(result).getByText('Hello there, friend.')).toBeInTheDocument();
    expect(within(result).getByRole('button', { name: 'Copy' })).toBeEnabled();
    expect(calls[0]?.body).toEqual({ text: 'hi', tone: 'friendly', targetLength: 'same' });
    expect(calls[0]?.headers.get('x-runvey-workspace')).toBe(TEAM_WORKSPACE.id);
  });

  it('while rewriting, the button keeps focus and ignores more clicks', async () => {
    preferTeamWorkspace();
    let release: () => void = () => {};
    let posts = 0;
    installFakeApi({
      'GET /api/workspaces': () => ({ body: { workspaces: [TEAM_WORKSPACE] } }),
      'GET /api/ai/status': () => ({ body: OK_STATUS }),
      'POST /api/ai/tools/rewrite': () => {
        posts++;
        return new Promise((resolve) => {
          release = () => resolve({ body: { text: 'Hello.' } });
        });
      },
    });
    await renderApp('/tools/content-rewriter');
    await paste('Text', 'hi');
    const u = userEvent.setup();
    await u.click(await within(main()).findByRole('button', { name: 'Rewrite' }));
    const busy = await within(main()).findByRole('button', { name: 'Rewriting…' });
    expect(busy).not.toBeDisabled();
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    expect(busy).toHaveFocus();
    await u.click(busy);
    expect(posts).toBe(1);
    release();
    expect(await within(main()).findByRole('button', { name: 'Rewrite' })).toHaveFocus();
  });

  it('says why when AI is off', async () => {
    installFakeApi();
    await renderApp('/tools/content-rewriter');
    expect(await within(main()).findByText("AI isn't set up")).toBeInTheDocument();
    expect(within(main()).queryByRole('button', { name: 'Rewrite' })).toBeNull();
  });
});

describe('Document Converter', () => {
  it('PDF download posts the built HTML', async () => {
    const calls: FakeCall[] = [];
    installFakeApi({
      'POST /api/tools/pdf': (call) => {
        calls.push(call);
        return { raw: new Blob(['%PDF-1.7']), contentType: 'application/pdf' };
      },
    });
    await renderApp('/tools/document-converter');
    await paste('Source', '# Hello\n\nSome *text*.');
    await paste('Title', 'Notes');
    const u = userEvent.setup();
    await u.selectOptions(within(main()).getByRole('combobox', { name: 'Paper' }), 'letter');
    await u.click(within(main()).getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(created).toHaveLength(1));
    const body = calls[0]?.body as { html: string; title: string; paper: string };
    expect(body.title).toBe('Notes');
    expect(body.paper).toBe('letter');
    expect(body.html).toContain('<h1 id="hello">Hello</h1>');
    expect(body.html).toContain('<title>Notes</title>');
    expect(created[0]?.type).toBe('application/pdf');
    expect(
      within(main()).getByText(
        "To make the PDF, the document is sent to this Runvey server. It isn't kept.",
      ),
    ).toBeInTheDocument();
  });

  it('while the PDF is made, its button keeps focus and ignores more clicks', async () => {
    let release: () => void = () => {};
    let posts = 0;
    installFakeApi({
      'POST /api/tools/pdf': () => {
        posts++;
        return new Promise((resolve) => {
          release = () => resolve({ raw: new Blob(['%PDF-1.7']), contentType: 'application/pdf' });
        });
      },
    });
    await renderApp('/tools/document-converter');
    await paste('Source', '# Hello');
    const u = userEvent.setup();
    await u.click(within(main()).getByRole('button', { name: 'Download PDF' }));
    const busy = await within(main()).findByRole('button', { name: 'Making the PDF…' });
    // Disabling the focused button would drop focus to the page, where Escape and Tab lose
    // their place; it stays focusable and says it is busy instead.
    expect(busy).not.toBeDisabled();
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    expect(busy).toHaveFocus();
    await u.click(busy);
    expect(posts).toBe(1);
    release();
    expect(await within(main()).findByRole('button', { name: 'Download PDF' })).toHaveFocus();
  });

  it('503 shows the message and HTML export still works', async () => {
    const message =
      "PDF export needs the browser that Runvey runs tests with, and it isn't installed on this server.";
    installFakeApi({
      'POST /api/tools/pdf': () => ({
        status: 503,
        body: { error: { code: 'UNAVAILABLE', message } },
      }),
    });
    await renderApp('/tools/document-converter');
    await paste('Source', '# Hello');
    const u = userEvent.setup();
    await u.click(within(main()).getByRole('button', { name: 'Download PDF' }));
    expect(await within(main()).findByRole('alert')).toHaveTextContent(message);
    await u.click(within(main()).getByRole('button', { name: 'Download HTML' }));
    expect(created).toHaveLength(1);
    expect(created[0]?.type).toBe('text/html');
    expect(await created[0]?.text()).toContain('<h1 id="hello">Hello</h1>');
  });

  it('the preview is sandboxed', async () => {
    installFakeApi();
    await renderApp('/tools/document-converter');
    await paste('Source', '# Hello');
    const frame = within(main()).getByTitle('Preview');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame.getAttribute('srcdoc')).toContain('<h1 id="hello">Hello</h1>');
  });
});

describe('HTML/FTL Viewer', () => {
  it('the FTL preview iframe is sandboxed with no scripts', async () => {
    installFakeApi();
    await renderApp('/tools/html-ftl-viewer');
    await paste(
      'Template',
      '<!doctype html><p>Hi ${name}</p><img src="https://t.test/p.gif"><script>alert(1)</script>',
    );
    await paste('Data (JSON)', '{"name":"Ada <3"}');
    const frame = within(main()).getByTitle('Preview');
    expect(frame).toHaveAttribute('sandbox', '');
    const doc = frame.getAttribute('srcdoc') ?? '';
    // The policy comes first, right after the doctype, so nothing before it can load.
    expect(
      doc.startsWith(
        '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">',
      ),
    ).toBe(true);
    expect(doc).toContain('<p>Hi Ada &lt;3</p>');
    await userEvent.click(within(main()).getByRole('button', { name: 'Phone' }));
    expect(within(main()).getByTitle('Preview')).toHaveStyle({ width: '375px' });
    // A wide preview scrolls sideways, so the keyboard can reach its scroll area.
    expect(
      within(main()).getByRole('region', { name: 'Preview frame, scrolls sideways' }),
    ).toHaveAttribute('tabindex', '0');
  });

  it('warnings name the line', async () => {
    installFakeApi();
    await renderApp('/tools/html-ftl-viewer');
    await paste('Template', '<p>\n${user.name}</p>\n<#macro x></#macro>');
    await paste('Data (JSON)', '{"user":{}}');
    const list = within(main()).getByRole('list', { name: 'Warnings' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Line 2: user.name is missing. Add a default, as in ${user.name!""}.',
      "Line 3: <#macro> isn't supported here, so it's shown as text.",
      "Line 3: </#macro> isn't supported here, so it's shown as text.",
    ]);
    await paste('Data (JSON)', '{"user":');
    expect(within(main()).getByText(/^Data isn't valid JSON/)).toBeInTheDocument();
  });
});
