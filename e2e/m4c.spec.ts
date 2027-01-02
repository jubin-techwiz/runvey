import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { REWRITTEN } from './fixtures/ai-fake.ts';
import { qaApi } from './fixtures/runvey-api.ts';
import { expect, test, watchCsp } from './fixtures.ts';
import { readState } from './state.ts';

// The M4c journey (spec §8), as the owner, on the instance the earlier journeys left (M4b added
// the AI provider, which is the scripted fake in e2e runs: fixtures/ai-fake.ts). Help for the
// page, Ask AI with a citation and a question the articles don't cover, then one job in each of
// the seven tools, and a Cron Studio link that survives a reload.

test.setTimeout(240_000);

// Opens a tool from ⌘K; its dialog is named after it.
async function openTool(page: Page, name: string) {
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Search Runvey' });
  await palette.getByRole('combobox').fill(name);
  await palette.getByRole('group', { name: 'Tools' }).getByRole('option', { name }).click();
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeTool(page: Page, name: string) {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name })).toBeHidden();
}

// Replaces the text of one side of Monaco's diff editor.
async function fillDiffSide(page: Page, side: 'original' | 'modified', text: string) {
  await page.locator(`.monaco-diff-editor .editor.${side} .view-lines`).click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText(text);
}

test('help for the page, Ask AI, and one job in each tool', async ({ page, request }) => {
  const csp = watchCsp(page);
  const main = page.getByRole('main');

  // 1. ? opens help; For this page shows the Automation page's article.
  await page.goto('/automation');
  await expect(page.getByRole('heading', { level: 1, name: 'Automation' })).toBeVisible();
  await page.keyboard.press('?');
  const sheet = page.getByRole('dialog', { name: 'Help' });
  const forPage = sheet.getByRole('region', { name: 'For this page' });
  await expect(forPage.getByRole('link', { name: /Schedule a test or suite/ })).toBeVisible();

  // 2. Ask AI: the scripted answer cites the schedules article, and the citation opens it.
  await sheet.getByRole('button', { name: 'Ask AI', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'AI assistant' });
  await expect(
    panel.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Help' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await panel.getByLabel('Ask about Runvey').fill('How do I schedule a run?');
  await panel.getByLabel('Ask about Runvey').press('Enter');
  const cite = panel.getByRole('link', { name: /^Source 1: Schedule a test or suite/ });
  await expect(cite).toBeVisible();
  await expect(cite).toHaveAttribute('href', /^\/help\/schedules#/);
  await cite.click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Schedule a test or suite' }),
  ).toBeVisible();

  // 3. A question no article covers: the not-covered message, with no model call needed.
  if (!(await panel.isVisible())) await page.getByRole('button', { name: 'AI assistant' }).click();
  await panel.getByRole('button', { name: 'New question' }).click();
  await panel.getByLabel('Ask about Runvey').fill('qwzx plugh frobnicate');
  await panel.getByLabel('Ask about Runvey').press('Enter');
  await expect(panel.getByText("The help articles don't cover this yet.")).toBeVisible();
  await page.keyboard.press('ControlOrMeta+j');
  await expect(panel).toBeHidden();

  // 4a. Diff Studio: two JSON bodies, and the structural list names the changed path.
  await page.goto('/runs');
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible();
  let tool = await openTool(page, 'Diff Studio');
  await expect(tool.locator('.monaco-diff-editor .editor.modified .view-lines')).toBeVisible();
  await fillDiffSide(page, 'original', '{"id": 7, "status": "open"}');
  await fillDiffSide(page, 'modified', '{"id": 7, "status": "closed"}');
  await tool.getByRole('button', { name: 'Structural' }).click();
  await expect(tool.getByRole('list', { name: 'Differences' })).toContainText('$.status');
  await closeTool(page, 'Diff Studio');

  // 4b. Cron Studio: an expression Runvey schedules accept.
  tool = await openTool(page, 'Cron Studio');
  await tool.getByLabel('Cron expression').fill('*/5 * * * *');
  await expect(tool.getByText('Works in Runvey schedules')).toBeVisible();
  await expect(tool.getByText(/every 5 minutes/i).first()).toBeVisible();
  await closeTool(page, 'Cron Studio');

  // 4c. Base64: encode héllo, swap, and decode it back.
  tool = await openTool(page, 'Base64 Encoder / Decoder');
  await tool.getByLabel('Text').fill('héllo');
  await expect(tool.getByRole('region', { name: 'Base64' })).toContainText('aMOpbGxv');
  await tool.getByRole('button', { name: 'Swap' }).click();
  await expect(tool.getByRole('button', { name: 'Decode' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(tool.getByRole('region', { name: 'Decoded' })).toContainText('héllo');
  await closeTool(page, 'Base64 Encoder / Decoder');

  // 4d. Code Snippet Generator, from Copy as code on an endpoint: curl by default.
  const { call } = await qaApi(request);
  const apis = await call<{ apis: Array<{ id: string; method: string; path: string }> }>(
    'GET',
    '/apis',
  );
  const listPets = apis.apis.find((a) => a.method === 'GET' && a.path === '/pets');
  if (!listPets) throw new Error('The M1 journey should have imported GET /pets.');
  await page.goto(`/apis/${readState().apiId}?endpoint=${listPets.id}`);
  await main.getByRole('button', { name: 'Copy as code' }).click();
  tool = page.getByRole('dialog', { name: 'Code Snippet Generator' });
  await expect(tool.getByLabel('Code')).toContainText('curl');
  await expect(tool.getByLabel('Code')).toContainText('/pets');
  await closeTool(page, 'Code Snippet Generator');

  // 4e. Content Rewriter, answered by the fake provider.
  tool = await openTool(page, 'Content Rewriter');
  await tool.getByLabel('Text').fill('pls check the login page its broken again');
  await tool.getByRole('button', { name: 'Rewrite' }).click();
  await expect(tool.getByRole('region', { name: 'Rewritten' })).toContainText(REWRITTEN);
  await closeTool(page, 'Content Rewriter');

  // 4f. Document Converter: the PDF download is a PDF.
  tool = await openTool(page, 'Document Converter');
  await tool.getByLabel('Source').fill('# Release notes\n\n- Help Center\n- Tools in ⌘K');
  const downloading = page.waitForEvent('download');
  await tool.getByRole('button', { name: 'Download PDF' }).click();
  const file = await (await downloading).path();
  expect(fs.readFileSync(file).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  // Chromium ignores the first history.back() after a download; the dialog closes anyway.
  await closeTool(page, 'Document Converter');

  // 4g. HTML/FTL Viewer: a template filled from JSON data, in the sandboxed preview.
  tool = await openTool(page, 'HTML/FTL Viewer');
  // biome-ignore lint/suspicious/noTemplateCurlyInString: FreeMarker's ${…}, not a JS template.
  await tool.getByLabel('Template').fill('<p>Hello ${name?cap_first}</p>');
  await tool.getByLabel('Data (JSON)').fill('{"name": "sam"}');
  await expect(tool.frameLocator('iframe[title="Preview"]').getByText('Hello Sam')).toBeVisible();
  await closeTool(page, 'HTML/FTL Viewer');

  // 5. A Cron Studio link keeps its state through a reload.
  await page.goto('/tools/cron-studio');
  await main.getByLabel('Cron expression').fill('0 9 * * 1-5');
  await expect(page).toHaveURL(/#.*e=0\+9\+\*\+\*\+1-5/);
  await page.reload();
  await expect(page.getByRole('main').getByLabel('Cron expression')).toHaveValue('0 9 * * 1-5');

  expect(csp).toEqual([]);
});
