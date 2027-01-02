import type { HelpSearchResponse, WhatsNew } from '@runvey/contracts';
import { Router } from 'express';
import { notFound } from '../errors.ts';
import type { HelpLibrary } from '../help/help-content.ts';
import { type HelpSearch, toHit } from '../help/help-search.ts';

const MAX_QUERY = 200;

// The Help Center: instance-wide and read-only (any signed-in person; no workspace data).
export function helpRouter(deps: {
  library: HelpLibrary;
  search: HelpSearch;
  whatsNew: WhatsNew;
}): Router {
  const router = Router();

  router.get('/help', (_req, res) => {
    res.json(deps.library.index);
  });
  router.get('/help/articles/:id', (req, res) => {
    const found = deps.library.article(String(req.params.id));
    if (!found) throw notFound('There is no help article with that id.');
    res.json(found);
  });
  router.get('/help/search', (req, res) => {
    const q = (typeof req.query.q === 'string' ? req.query.q : '').trim().slice(0, MAX_QUERY);
    const body: HelpSearchResponse = {
      hits: q ? deps.search.search(q, { limit: 10 }).map((s) => toHit(s, q)) : [],
    };
    res.json(body);
  });
  router.get('/help/whats-new', (_req, res) => {
    res.json(deps.whatsNew);
  });

  return router;
}
