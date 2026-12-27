import type { DetectedAuth } from '@runvey/contracts';
import { trimTrailingSlashes } from '../util/text.ts';

// What a definition says about authentication and where its API lives. Runvey only hints with this
// (it never applies credentials from a definition); without it people can't tell that an API wants
// HTTP Basic rather than a bearer token, or which host to call.

const SCHEME_LIMIT = 10;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function toScheme(id: string, raw: unknown): DetectedAuth {
  const def = obj(raw);
  const description = str(def.description)?.slice(0, 300) ?? null;
  const type = str(def.type) ?? '';
  const base = { id: id.slice(0, 100), description };
  if (type === 'basic') return { ...base, type: 'http-basic' }; // Swagger 2.0
  if (type === 'http') {
    const scheme = (str(def.scheme) ?? '').toLowerCase();
    return {
      ...base,
      type: scheme === 'basic' ? 'http-basic' : scheme === 'bearer' ? 'http-bearer' : 'other',
    };
  }
  if (type === 'apiKey') {
    const where = def.in === 'query' || def.in === 'cookie' ? def.in : 'header';
    const name = str(def.name)?.slice(0, 200);
    return { ...base, type: 'apiKey', in: where, ...(name ? { name } : {}) };
  }
  if (type === 'oauth2') return { ...base, type: 'oauth2' };
  if (type === 'openIdConnect') return { ...base, type: 'openIdConnect' };
  return { ...base, type: 'other' };
}

// Schemes the definition requires by default (its global `security`) come first.
export function extractAuthSchemes(doc: unknown): DetectedAuth[] {
  const d = obj(doc);
  const defs = obj(obj(d.components).securitySchemes ?? d.securityDefinitions);
  const all = Object.entries(defs).map(([id, def]) => toScheme(id, def));
  const required = new Set(
    (Array.isArray(d.security) ? d.security : []).flatMap((req) => Object.keys(obj(req))),
  );
  return [
    ...all.filter((s) => required.has(s.id)),
    ...all.filter((s) => !required.has(s.id)),
  ].slice(0, SCHEME_LIMIT);
}

export type DetectedServer = {
  // The base URL, with OpenAPI {server variables} rewritten as Runvey {{variables}}.
  baseUrl: string;
  // The server variables' defaults, to seed the source's variables.
  variables: Record<string, string>;
};

const trimSlash = trimTrailingSlashes;

// specUrl is where the definition was fetched from; absent for files and pastes, so a relative
// server URL gives no hint then.
export function extractServer(doc: unknown, specUrl?: string): DetectedServer | undefined {
  const d = obj(doc);
  try {
    const server = obj(Array.isArray(d.servers) ? d.servers[0] : undefined);
    const url = str(server.url);
    if (url) {
      const variables: Record<string, string> = {};
      const serverVars = obj(server.variables);
      let base = url.replace(/\{([\w.-]+)\}/g, (_m, name: string) => {
        const def = obj(serverVars[name]).default;
        if (def !== undefined) variables[name] = String(def);
        return `{{${name}}}`;
      });
      if (!/^https?:\/\//i.test(base)) {
        if (!specUrl) return undefined;
        base = new URL(base, specUrl).toString();
      }
      return { baseUrl: trimSlash(base), variables };
    }
    if (typeof d.swagger === 'string') {
      const host = str(d.host);
      if (!specUrl && !host) return undefined;
      const spec = specUrl ? new URL(specUrl) : undefined;
      const schemes = Array.isArray(d.schemes)
        ? d.schemes.filter((s): s is string => typeof s === 'string')
        : [];
      const scheme = schemes.length
        ? schemes.includes('https')
          ? 'https'
          : schemes[0]
        : (spec?.protocol ?? 'https:').replace(':', '');
      return {
        baseUrl: trimSlash(`${scheme}://${host ?? spec?.host}${str(d.basePath) ?? ''}`),
        variables: {},
      };
    }
  } catch {
    // A malformed servers entry or host: no hint is better than a wrong one.
  }
  return undefined;
}
