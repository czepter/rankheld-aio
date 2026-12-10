// Reads JSON-LD script texts into the objects they describe.

export type JsonLdNode = Record<string, unknown>;

/** Scripts longer than this are counted but not parsed. */
const SCRIPT_MAX = 1_000_000;
const DEPTH_MAX = 12;
const NODES_MAX = 5_000;

export type JsonLdRead = {
  blocks: number;
  parseErrors: number;
  /** Every object that has a `@type`, nested ones included. */
  nodes: JsonLdNode[];
};

const isObject = (value: unknown): value is JsonLdNode =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Removes the comment and CDATA wrappers some templates put round JSON. */
function unwrap(text: string): string {
  let value = text.replace(/^\uFEFF/, "").trim();
  value = value.replace(/^<!--/, "").replace(/-->$/, "").trim();
  value = value.replace(/^\/\/\s*<!\[CDATA\[/, "").replace(/^<!\[CDATA\[/, "");
  value = value.replace(/\/\/\s*\]\]>$/, "").replace(/\]\]>$/, "");
  return value.trim();
}

/** `@type` as a list of bare names: `https://schema.org/Product` is `Product`. */
export function typesOf(node: JsonLdNode): string[] {
  const raw = node["@type"];
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim().replace(/^https?:\/\/schema\.org\//i, ""))
    .filter(Boolean);
}

const idOf = (node: JsonLdNode): string | null => {
  const id = node["@id"];
  return typeof id === "string" && id.trim() ? id.trim() : null;
};

/** `{"@id": "#offer"}`, optionally with a `@type`: a pointer, not a node. */
function isReference(node: JsonLdNode): boolean {
  return (
    idOf(node) !== null &&
    Object.keys(node).every((key) => key === "@id" || key === "@type")
  );
}

/** Every object with a `@id` and something to say, by that id. */
function collectDefinitions(
  value: unknown,
  depth: number,
  out: Map<string, JsonLdNode>,
): void {
  if (depth > DEPTH_MAX) return;
  if (Array.isArray(value)) {
    for (const entry of value) collectDefinitions(entry, depth + 1, out);
    return;
  }
  if (!isObject(value)) return;
  const id = idOf(value);
  if (id !== null && !isReference(value) && !out.has(id)) out.set(id, value);
  for (const child of Object.values(value)) {
    collectDefinitions(child, depth + 1, out);
  }
}

/** How many objects one read may copy while resolving references. */
const RESOLVE_BUDGET = 50_000;

/**
 * A copy of `value` with every reference replaced by the node it points to.
 * A node already being resolved is left as the reference, so a loop of
 * references ends there.
 */
function resolveReferences(
  value: unknown,
  definitions: ReadonlyMap<string, JsonLdNode>,
  depth: number,
  active: ReadonlySet<string>,
  budget: { left: number },
): unknown {
  if (depth > DEPTH_MAX || budget.left <= 0) return value;
  if (Array.isArray(value)) {
    return value.map((entry) =>
      resolveReferences(entry, definitions, depth + 1, active, budget),
    );
  }
  if (!isObject(value)) return value;

  const id = idOf(value);
  if (id !== null && isReference(value)) {
    const target = definitions.get(id);
    if (target && !active.has(id)) {
      return resolveReferences(target, definitions, depth + 1, active, budget);
    }
    return value;
  }

  budget.left -= 1;
  const inside = id !== null ? new Set(active).add(id) : active;
  const copy: JsonLdNode = {};
  for (const [key, child] of Object.entries(value)) {
    copy[key] = resolveReferences(
      child,
      definitions,
      depth + 1,
      inside,
      budget,
    );
  }
  return copy;
}

/**
 * Objects with a `@type`, nested ones included. A reference that points at a
 * node on the page is not one of them: the node it points to is.
 */
function walk(
  value: unknown,
  depth: number,
  definitions: ReadonlyMap<string, JsonLdNode>,
  out: JsonLdNode[],
): void {
  if (depth > DEPTH_MAX || out.length >= NODES_MAX) return;
  if (Array.isArray(value)) {
    for (const entry of value) walk(entry, depth + 1, definitions, out);
    return;
  }
  if (!isObject(value)) return;
  const id = idOf(value);
  const resolvable = id !== null && isReference(value) && definitions.has(id);
  if (!resolvable && typesOf(value).length > 0) out.push(value);
  for (const child of Object.values(value)) {
    walk(child, depth + 1, definitions, out);
  }
}

export function readJsonLd(scripts: readonly string[]): JsonLdRead {
  const read: JsonLdRead = {
    blocks: scripts.length,
    parseErrors: 0,
    nodes: [],
  };
  const roots: unknown[] = [];
  for (const script of scripts) {
    if (script.length > SCRIPT_MAX) {
      read.parseErrors += 1;
      continue;
    }
    try {
      roots.push(JSON.parse(unwrap(script)));
    } catch {
      read.parseErrors += 1;
    }
  }

  // References are resolved across all blocks: a page often defines the
  // product in one script and points at it from another.
  const definitions = new Map<string, JsonLdNode>();
  for (const root of roots) collectDefinitions(root, 0, definitions);

  // Arrays and `@graph` are walked like any other nesting.
  const found: JsonLdNode[] = [];
  for (const root of roots) walk(root, 0, definitions, found);

  const budget = { left: RESOLVE_BUDGET };
  read.nodes =
    definitions.size === 0
      ? found
      : found.map(
          (node) =>
            resolveReferences(
              node,
              definitions,
              0,
              new Set(),
              budget,
            ) as JsonLdNode,
        );
  return read;
}

export { isObject };
