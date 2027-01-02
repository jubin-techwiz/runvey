import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WhatsNew } from '@runvey/contracts';

// What's new comes from CHANGELOG.md (written by release-please): the Features of the latest
// releases, with scopes and commit links removed, so there are no separate release notes to keep.

const RELEASE = /^## \[?(\d+\.\d+\.\d+[^\]\s)]*)\]?(?:\([^)]*\))?(?:\s*\((\d{4}-\d{2}-\d{2})\))?/;

const clean = (line: string) => {
  const text = line
    .replace(/^\*\*[^*]+:\*\*\s*/, '')
    .replace(/\s*\(\[[0-9a-f]{7,40}\]\([^)]*\)\)\s*$/i, '')
    .trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export function parseWhatsNew(changelog: string, count = 3): WhatsNew {
  const releases: WhatsNew['releases'] = [];
  let current: WhatsNew['releases'][number] | null = null;
  let inFeatures = false;
  const push = () => {
    if (current?.features.length) releases.push(current);
  };
  for (const line of changelog.replace(/\r\n/g, '\n').split('\n')) {
    const release = RELEASE.exec(line);
    if (release) {
      push();
      current = { version: release[1] ?? '', date: release[2] ?? null, features: [] };
      inFeatures = false;
    } else if (/^## /.test(line)) {
      push();
      current = null;
    } else if (/^### /.test(line)) inFeatures = /^### Features\s*$/i.test(line);
    else if (current && inFeatures) {
      const bullet = /^[*-] (.+)$/.exec(line);
      const feature = bullet?.[1] ? clean(bullet[1]) : '';
      if (feature && !current.features.includes(feature)) current.features.push(feature);
    }
  }
  push();
  return { releases: releases.slice(0, count) };
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The repository root in a checkout (from src/help), and beside dist/ in the image.
const PLACES = ['../../../../CHANGELOG.md', '../../CHANGELOG.md'];

export function loadWhatsNew(): WhatsNew {
  for (const place of PLACES) {
    const file = path.resolve(HERE, place);
    if (fs.existsSync(file)) return parseWhatsNew(fs.readFileSync(file, 'utf8'));
  }
  return { releases: [] };
}
