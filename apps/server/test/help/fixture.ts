import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A small, valid help folder, reused by the help tests. Extra or replaced files go on top.
export const GOOD: Record<string, string> = {
  'collections.json': JSON.stringify({
    collections: [
      { key: 'getting-started', title: 'Getting started', order: 1 },
      { key: 'automation', title: 'Automation', order: 2 },
      { key: 'tools', title: 'Tools', order: 3 },
    ],
  }),
  'screens.json': JSON.stringify([
    { route: '/automation', tab: null, articles: ['schedules'] },
    { route: '/tools/$toolId', tab: null, articles: ['base64'] },
  ]),
  'articles/getting-started/install.md': `---
id: install
title: Install Runvey
summary: Run Runvey with Docker on your own server.
collection: getting-started
type: tutorial
order: 1
keywords: [docker, compose]
related: [schedules]
---
Runvey runs as one container next to Postgres.

## Start the containers

Run \`docker compose up -d\`. Set RUNVEY_MAX_BROWSER_SESSIONS to limit browsers.

## Sign in for the first time

Open the address and create the first account. See [schedules](/help/schedules#create-a-schedule).
`,
  'articles/automation/schedules.md': `---
id: schedules
title: Schedule a test or suite
summary: Run tests on their own at set times.
collection: automation
type: how-to
order: 1
keywords: [cron, nightly]
---
## Create a schedule

Go to Automation and choose New schedule.

## Pick when it runs

Type a cron expression such as \`30 2 * * 1-5\`, or open Cron Studio.
`,
  'articles/tools/base64.md': `---
id: base64
title: Base64 Encoder / Decoder
summary: Encode and decode Base64 text and files.
collection: tools
type: reference
order: 1
---
## Decode

Paste Base64 and choose Decode. Invalid characters are named with their position.
`,
};

export function writeHelp(files: Record<string, string | null> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runvey-help-'));
  for (const [name, text] of Object.entries({ ...GOOD, ...files })) {
    if (text === null) continue;
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}

export const article = (front: Record<string, string>, body = '## One\n\nText.\n') =>
  `---\n${Object.entries(front)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n---\n${body}`;
