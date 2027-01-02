import { z } from 'zod';
import {
  HelpArticle,
  HelpAskRequest,
  HelpIndex,
  HelpSearchResponse,
  PdfRequest,
  RewriteRequest,
  RewriteResponse,
  WhatsNew,
} from './help.ts';
import { errorResponse, json, jsonBody, type Paths } from './openapi-helpers.ts';

const tags = ['Help'];

export const helpPaths: Paths = {
  '/api/help': {
    get: {
      tags,
      summary: 'Help collections, article summaries and the screen map',
      responses: { '200': json(HelpIndex, 'The help index'), default: errorResponse },
    },
  },
  '/api/help/articles/{id}': {
    get: {
      tags,
      summary: 'One help article',
      requestParams: { path: z.object({ id: z.string() }) },
      responses: { '200': json(HelpArticle, 'The article'), default: errorResponse },
    },
  },
  '/api/help/search': {
    get: {
      tags,
      summary: 'Keyword search over help sections (no AI)',
      requestParams: { query: z.object({ q: z.string().optional() }) },
      responses: { '200': json(HelpSearchResponse, 'Up to 10 hits'), default: errorResponse },
    },
  },
  '/api/help/whats-new': {
    get: {
      tags,
      summary: "What's new in the latest releases",
      responses: { '200': json(WhatsNew, 'Releases, newest first'), default: errorResponse },
    },
  },
};

export const helpAskPaths: Paths = {
  '/api/ai/help/ask': {
    post: {
      tags,
      summary: 'Ask AI, answered only from help articles; streams server-sent events',
      description:
        'Events: delta (text), done (citations, notCovered, closest articles), error (code).',
      requestBody: jsonBody(HelpAskRequest),
      responses: {
        '200': {
          description: 'An event stream',
          content: { 'text/event-stream': { schema: z.string() } },
        },
        default: errorResponse,
      },
    },
  },
};

export const toolsPaths: Paths = {
  '/api/ai/tools/rewrite': {
    post: {
      tags: ['Tools'],
      summary: 'Rewrite text in another tone or length with the workspace AI provider',
      requestBody: jsonBody(RewriteRequest),
      responses: { '200': json(RewriteResponse, 'The rewritten text'), default: errorResponse },
    },
  },
  '/api/tools/pdf': {
    post: {
      tags: ['Tools'],
      summary: 'Render an HTML document as a PDF, with scripts and the network off',
      requestBody: jsonBody(PdfRequest),
      responses: {
        '200': { description: 'The PDF', content: { 'application/pdf': { schema: z.string() } } },
        default: errorResponse,
      },
    },
  },
};
