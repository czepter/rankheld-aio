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

function walk(value: unknown, depth: number, out: JsonLdNode[]): void {
  if (depth > DEPTH_MAX || out.length >= NODES_MAX) return;
  if (Array.isArray(value)) {
    for (const entry of value) walk(entry, depth + 1, out);
    return;
  }
  if (!isObject(value)) return;
  if (typesOf(value).length > 0) out.push(value);
  for (const child of Object.values(value)) walk(child, depth + 1, out);
}

export function readJsonLd(scripts: readonly string[]): JsonLdRead {
  const read: JsonLdRead = {
    blocks: scripts.length,
    parseErrors: 0,
    nodes: [],
  };
  for (const script of scripts) {
    if (script.length > SCRIPT_MAX) {
      read.parseErrors += 1;
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(unwrap(script));
    } catch {
      read.parseErrors += 1;
      continue;
    }
    // Arrays and `@graph` are walked like any other nesting.
    walk(parsed, 0, read.nodes);
  }
  return read;
}

export { isObject };
