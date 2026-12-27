import { InvalidDefinitionError } from './errors.ts';

// Resolves $ref inside one document, for the parts of it Runvey stores.
//
// - Only local references (#/…). External files and URLs are refused: following them would make
//   Runvey fetch addresses chosen by the definition's author.
// - A schema that refers back to itself (a tree node, a linked list) is valid OpenAPI. Where a
//   reference is already being expanded further up, it stays as {"$ref": "#/…"}.
// - A reference that leads only to other references and back (A → B → A) is not valid: refused.
// - Expanding references copies them. A definition that refers to the level below many times, many
//   levels deep, would expand to billions of nodes. Expansion stops past maxDepth nested
//   references (kept as $ref) and is refused past maxNodes in total.

export type RefResolverLimits = { maxNodes: number; maxDepth: number };

const decodeToken = (t: string) => t.replace(/~1/g, '/').replace(/~0/g, '~');

function pointer(root: unknown, ref: string): unknown {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let node: unknown = root;
  for (const raw of ref.slice(2).split('/')) {
    let token: string;
    try {
      token = decodeToken(decodeURIComponent(raw));
    } catch {
      return undefined;
    }
    if (node === null || typeof node !== 'object' || !Object.hasOwn(node, token)) return undefined;
    node = (node as Record<string, unknown>)[token];
  }
  return node;
}

export function createRefResolver(root: unknown, limits: RefResolverLimits) {
  let nodes = 0;
  const count = () => {
    nodes++;
    if (nodes > limits.maxNodes) {
      throw new InvalidDefinitionError(
        "This definition is too large once its references are expanded. Runvey can't import it as it is.",
      );
    }
  };

  // expanding: references being expanded above this point. aliases: the chain of references
  // followed since the last real object (to tell recursion from a pure cycle).
  const walk = (
    value: unknown,
    expanding: readonly string[],
    aliases: readonly string[],
  ): unknown => {
    count();
    if (Array.isArray(value)) return value.map((v) => walk(v, expanding, []));
    if (value === null || typeof value !== 'object') return value;
    const obj = value as Record<string, unknown>;
    const ref = obj.$ref;
    if (typeof ref === 'string') {
      if (!ref.startsWith('#')) {
        throw new InvalidDefinitionError(
          `External references aren't supported: "${ref.slice(0, 200)}". Bundle the definition into one file first.`,
        );
      }
      if (aliases.includes(ref)) {
        throw new InvalidDefinitionError(
          `This definition has a $ref cycle: ${[...aliases, ref].join(' → ').slice(0, 300)}.`,
        );
      }
      if (expanding.includes(ref) || expanding.length >= limits.maxDepth) return { $ref: ref };
      const target = pointer(root, ref);
      if (target === undefined)
        throw new InvalidDefinitionError(`Can't find "${ref.slice(0, 200)}" in this definition.`);
      const resolved = walk(target, [...expanding, ref], [...aliases, ref]);
      const siblings = Object.entries(obj).filter(([k]) => k !== '$ref');
      if (
        siblings.length === 0 ||
        resolved === null ||
        typeof resolved !== 'object' ||
        Array.isArray(resolved)
      ) {
        return resolved;
      }
      // OpenAPI 3.1 lets a $ref carry siblings such as description: they override the target's.
      return {
        ...resolved,
        ...Object.fromEntries(siblings.map(([k, v]) => [k, walk(v, expanding, [])])),
      };
    }
    // fromEntries defines own keys, so a key such as __proto__ in a definition stays a plain key.
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, walk(v, expanding, [])]));
  };

  return (value: unknown): unknown => walk(value, [], []);
}
