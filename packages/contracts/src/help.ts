import { z } from 'zod';
import type { AiErrorCode } from './ai.ts';

// Help Center: articles shipped with the product (apps/server/help), searched without AI, and
// Ask AI, which answers only from them. Plus the two tool calls that reach the server.

const bytes = (s: string) => new TextEncoder().encode(s).length;

export const HelpArticleType = z
  .enum(['tutorial', 'how-to', 'concept', 'troubleshooting', 'reference'])
  .meta({ id: 'HelpArticleType' });
export type HelpArticleType = z.infer<typeof HelpArticleType>;

export const HelpCollection = z
  .object({ key: z.string(), title: z.string(), order: z.number() })
  .meta({ id: 'HelpCollection' });
export type HelpCollection = z.infer<typeof HelpCollection>;

export const HelpArticleSummary = z
  .object({
    id: z.string(),
    title: z.string(),
    summary: z.string(),
    collection: z.string(),
    type: HelpArticleType,
  })
  .meta({ id: 'HelpArticleSummary' });
export type HelpArticleSummary = z.infer<typeof HelpArticleSummary>;

// A route pattern as in the web app's route tree (and the tab search value, where a page has tabs)
// and the articles listed first under "For this page".
export const HelpScreen = z
  .object({ route: z.string(), tab: z.string().nullable(), articles: z.array(z.string()) })
  .meta({ id: 'HelpScreen' });
export type HelpScreen = z.infer<typeof HelpScreen>;

export const HelpIndex = z
  .object({
    collections: z.array(HelpCollection),
    types: z.array(HelpArticleType),
    articles: z.array(HelpArticleSummary),
    screens: z.array(HelpScreen),
  })
  .meta({ id: 'HelpIndex' });
export type HelpIndex = z.infer<typeof HelpIndex>;

export const HelpArticle = HelpArticleSummary.extend({
  markdown: z.string(),
  sections: z.array(z.object({ anchor: z.string(), title: z.string() })),
  related: z.array(HelpArticleSummary),
}).meta({ id: 'HelpArticle' });
export type HelpArticle = z.infer<typeof HelpArticle>;

export const HelpSearchHit = z
  .object({
    articleId: z.string(),
    articleTitle: z.string(),
    anchor: z.string().nullable(),
    sectionTitle: z.string().nullable(),
    snippet: z.string(),
  })
  .meta({ id: 'HelpSearchHit' });
export type HelpSearchHit = z.infer<typeof HelpSearchHit>;

export const HelpSearchResponse = z
  .object({ hits: z.array(HelpSearchHit) })
  .meta({ id: 'HelpSearchResponse' });
export type HelpSearchResponse = z.infer<typeof HelpSearchResponse>;

export const WhatsNew = z
  .object({
    releases: z.array(
      z.object({ version: z.string(), date: z.string().nullable(), features: z.array(z.string()) }),
    ),
  })
  .meta({ id: 'WhatsNew' });
export type WhatsNew = z.infer<typeof WhatsNew>;

export const HELP_ASK_MAX_QUESTION = 1000;
export const HELP_ASK_MAX_HISTORY = 6;

export const HelpAskRequest = z
  .object({
    question: z.string().trim().min(1, 'Type a question.').max(HELP_ASK_MAX_QUESTION),
    // The route pattern of the page the person is on, for "For this page" ranking.
    screen: z.string().max(200).nullable(),
    history: z
      .array(z.object({ question: z.string().max(4000), answer: z.string().max(64_000) }))
      .max(HELP_ASK_MAX_HISTORY),
  })
  .meta({ id: 'HelpAskRequest' });
export type HelpAskRequest = z.infer<typeof HelpAskRequest>;

export const HelpCitation = z
  .object({
    n: z.number().int().min(1),
    articleId: z.string(),
    anchor: z.string().nullable(),
    title: z.string(),
  })
  .meta({ id: 'HelpCitation' });
export type HelpCitation = z.infer<typeof HelpCitation>;

export type HelpAskEvent =
  | { event: 'delta'; data: { text: string } }
  | {
      event: 'done';
      data: { citations: HelpCitation[]; notCovered: boolean; closest: HelpArticleSummary[] };
    }
  | { event: 'error'; data: { code: AiErrorCode; message: string } };

export const RewriteTone = z.enum(['neutral', 'friendly', 'formal', 'concise']);
export type RewriteTone = z.infer<typeof RewriteTone>;
export const RewriteLength = z.enum(['shorter', 'same', 'longer']);
export type RewriteLength = z.infer<typeof RewriteLength>;
export const REWRITE_MAX_BYTES = 8192;

export const RewriteRequest = z
  .object({
    text: z
      .string()
      .min(1, 'Type or paste some text.')
      .refine((s) => bytes(s) <= REWRITE_MAX_BYTES, 'The text is too long (at most 8 KB).'),
    tone: RewriteTone,
    targetLength: RewriteLength,
  })
  .meta({ id: 'RewriteRequest' });
export type RewriteRequest = z.infer<typeof RewriteRequest>;

export const RewriteResponse = z.object({ text: z.string() }).meta({ id: 'RewriteResponse' });
export type RewriteResponse = z.infer<typeof RewriteResponse>;

export const PDF_MAX_BYTES = 2 * 1024 * 1024;

export const PdfRequest = z
  .object({
    html: z
      .string()
      .min(1)
      .refine((s) => bytes(s) <= PDF_MAX_BYTES, 'The document is too large (at most 2 MB).'),
    title: z.string().trim().min(1).max(200),
    paper: z.enum(['a4', 'letter']),
  })
  .meta({ id: 'PdfRequest' });
export type PdfRequest = z.infer<typeof PdfRequest>;
