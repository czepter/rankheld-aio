import { createHash } from "node:crypto";

import { DataForSeoTransportError } from "#server/infra/provider/dataforseo-http";

import {
  createFakeProvider,
  type FakeProvider,
  type Sent,
} from "./backlinks-fake-provider";

/**
 * A stand-in for the three backlink table endpoints (RANKH-55): `backlinks`,
 * `referring_domains` and `domain_pages`. It rejects what the real ones reject
 * (an unknown field, an operator the field's type does not take, more than 8
 * conditions, a regex above 1,000 characters or with a look-around, three or
 * more `order_by` rules than allowed, a limit above 1,000, an offset above
 * 20,000, a token that does not match its request) with 40501 at cost 0, and the
 * tests assert that none were sent. The referring domains and the top pages are
 * derived from one list of links, so the three tables agree with each other.
 *
 * It is deliberately as unhelpful as a real one may be: referring domains are
 * main domains (all hosts below one count together, while a link's
 * `domain_from` is its host); rows that tie on every `order_by` rule come back
 * in another order on the next call; a `search_after_token` carries the sort
 * values of the last row only.
 *
 * Field names and limits are the ones of the provider's public docs; see
 * `backlink-tables-request.ts`. The 20,000 offset limit is applied to all three
 * endpoints (the docs state it for `backlinks` only).
 */

export type FakeLink = {
  domain_from: string;
  url_from: string;
  url_to: string;
  anchor: string | null;
  page_from_title: string | null;
  dofollow: boolean;
  is_new: boolean;
  is_lost: boolean;
  is_broken: boolean;
  backlink_spam_score: number;
  rank: number;
  page_from_rank: number;
  domain_from_rank: number;
  first_seen: string;
  last_seen: string;
  links_count: number;
  attributes: string[];
};

export function makeLink(over: Partial<FakeLink> = {}): FakeLink {
  return {
    domain_from: "blog.example.org",
    url_from: "https://blog.example.org/post",
    url_to: "https://example.com/",
    anchor: "example",
    page_from_title: "A post",
    dofollow: true,
    is_new: false,
    is_lost: false,
    is_broken: false,
    backlink_spam_score: 5,
    rank: 20,
    page_from_rank: 30,
    domain_from_rank: 50,
    first_seen: "2025-01-02 03:04:05 +00:00",
    last_seen: "2026-11-02 03:04:05 +00:00",
    links_count: 1,
    attributes: [],
    ...over,
  };
}

/** `count` links from `domain`, each from its own page, to the given pages in turn. */
export function linksFrom(
  domain: string,
  count: number,
  over: Partial<FakeLink> = {},
  targets: string[] = ["https://example.com/"],
): FakeLink[] {
  return Array.from({ length: count }, (_, i) =>
    makeLink({
      domain_from: domain,
      url_from: `https://${domain}/page-${i + 1}`,
      url_to: targets[i % targets.length]!,
      page_from_title: `Page ${i + 1} of ${domain}`,
      anchor: `anchor ${i + 1}`,
      ...over,
    }),
  );
}

export type TablesFake = FakeProvider & {
  /** The links to the target; the three tables are derived from them. */
  links: FakeLink[];
  /** HTTP status per target page; a page not listed answers 200. */
  pageStatus: Record<string, number>;
  /** Pages the provider knows without a link (they must never be listed as top pages). */
  pagesWithoutLinks: { page: string; status: number }[];
  /** Adds this many bytes of context text to every link item (as the real answer has). */
  bloatBytes: number;
  /** Calls to a table endpoint that passed validation, counted from 0. */
  tableCalls: number;
  /** The nth table call (from 0) answers with this status code, at the price of the task. */
  failCall: Record<number, number>;
  /** The nth table call times out. */
  timeoutCall: Set<number>;
  /** The nth table call answers 40102 "no search results". */
  emptyCall: Set<number>;
  /** `total_count` of a chained answer counts only the rows from that block on. */
  totalCountReportsRest: boolean;
  /** Each later chained block starts this many rows early (the data moved in between). */
  shiftRows: number;
  /** Tokens the fake handed out, by request fingerprint (for assertions). */
  tokensIssued: number;
};

const TASK_USD = 0.024;
const ROW_USD = 0.000036;

const MAX_CONDITIONS = 8;
const MAX_ORDER_RULES = 3;
const MAX_LIMIT = 1000;
const MAX_OFFSET = 20_000;
const MAX_REGEX = 1000;

type FieldType = "string" | "number" | "boolean" | "datetime";

const LINK_FIELDS: Record<string, FieldType> = {
  domain_from: "string",
  url_from: "string",
  url_to: "string",
  anchor: "string",
  page_from_title: "string",
  dofollow: "boolean",
  is_new: "boolean",
  is_lost: "boolean",
  is_broken: "boolean",
  backlink_spam_score: "number",
  rank: "number",
  page_from_rank: "number",
  domain_from_rank: "number",
  first_seen: "datetime",
  last_seen: "datetime",
  links_count: "number",
  group_count: "number",
};

const DOMAIN_FIELDS: Record<string, FieldType> = {
  domain: "string",
  rank: "number",
  backlinks: "number",
  first_seen: "datetime",
  backlinks_spam_score: "number",
  broken_backlinks: "number",
  broken_pages: "number",
  referring_pages: "number",
};

const PAGE_FIELDS: Record<string, FieldType> = {
  page: "string",
  status_code: "number",
  "page_summary.backlinks": "number",
  "page_summary.referring_domains": "number",
  "page_summary.rank": "number",
  "page_summary.broken_backlinks": "number",
  "page_summary.first_seen": "datetime",
};

const OPERATORS: Record<FieldType, Set<string>> = {
  string: new Set([
    "=",
    "<>",
    "in",
    "not_in",
    "like",
    "not_like",
    "ilike",
    "not_ilike",
    "regex",
    "not_regex",
  ]),
  number: new Set(["=", "<>", "<", "<=", ">", ">=", "in", "not_in"]),
  boolean: new Set(["=", "<>"]),
  datetime: new Set(["=", "<>", "<", "<=", ">", ">="]),
};

const COMMON_FIELDS = [
  "target",
  "include_subdomains",
  "include_indirect_links",
  "exclude_internal_backlinks",
  "internal_list_limit",
  "backlinks_status_type",
  "order_by",
  "limit",
  "offset",
  "rank_scale",
  "tag",
];

const ENDPOINTS = {
  links: {
    path: "/v3/backlinks/backlinks/live",
    fields: new Set([
      ...COMMON_FIELDS,
      "mode",
      "filters",
      "search_after_token",
    ]),
    filterFields: LINK_FIELDS,
    orderFields: LINK_FIELDS,
  },
  domains: {
    path: "/v3/backlinks/referring_domains/live",
    fields: new Set([...COMMON_FIELDS, "filters", "backlinks_filters"]),
    filterFields: DOMAIN_FIELDS,
    orderFields: DOMAIN_FIELDS,
  },
  pages: {
    path: "/v3/backlinks/domain_pages/live",
    fields: new Set([...COMMON_FIELDS, "filters", "backlinks_filters"]),
    filterFields: PAGE_FIELDS,
    orderFields: PAGE_FIELDS,
  },
} as const;

type EndpointKind = keyof typeof ENDPOINTS;

function kindOf(path: string): EndpointKind | null {
  for (const kind of Object.keys(ENDPOINTS) as EndpointKind[]) {
    if (ENDPOINTS[kind].path === path) return kind;
  }
  return null;
}

type Leaf = [string, string, unknown];

function isLeaf(part: unknown): part is unknown[] {
  return (
    Array.isArray(part) && part.length === 3 && typeof part[0] === "string"
  );
}

/** The conditions of a filter expression, or null when it is not one. */
function leavesOf(expression: unknown): Leaf[] | null {
  if (!Array.isArray(expression) || expression.length === 0) return null;
  if (typeof expression[0] === "string") {
    return isLeaf(expression) ? [expression as Leaf] : null;
  }
  const leaves: Leaf[] = [];
  for (const [i, part] of expression.entries()) {
    if (i % 2 === 1) {
      if (part !== "and" && part !== "or") return null;
      continue;
    }
    if (!Array.isArray(part)) return null;
    const inner = leavesOf(part);
    if (inner === null) return null;
    leaves.push(...inner);
  }
  return expression.length % 2 === 1 ? leaves : null;
}

function validateLeaf(
  leaf: Leaf,
  fields: Record<string, FieldType>,
  out: string[],
): void {
  const [field, operator, value] = leaf;
  const type = fields[field];
  if (type === undefined) {
    out.push(`unknown filter field ${field}`);
    return;
  }
  if (!OPERATORS[type].has(operator)) {
    out.push(`operator ${operator} does not take ${type} field ${field}`);
    return;
  }
  const check = (single: unknown): string | null => {
    if (type === "string" || type === "datetime") {
      return typeof single === "string" ? null : "needs a string";
    }
    if (type === "number") {
      return typeof single === "number" && Number.isFinite(single)
        ? null
        : "needs a number";
    }
    return typeof single === "boolean" ? null : "needs a boolean";
  };
  if (operator === "in" || operator === "not_in") {
    if (!Array.isArray(value) || value.length === 0) {
      out.push(`${operator} on ${field} needs a list`);
    } else if (value.some((single) => check(single) !== null)) {
      out.push(`${operator} on ${field}: wrong value type`);
    }
    return;
  }
  const wrong = check(value);
  if (wrong !== null) {
    out.push(`${field} ${wrong}`);
    return;
  }
  if (operator === "regex" || operator === "not_regex") {
    const pattern = value as string;
    if (pattern.length > MAX_REGEX) out.push("regex above 1000 characters");
    else if (compileRegex(pattern) === null) out.push("invalid RE2 regex");
  }
  if (type === "datetime" && Number.isNaN(parseTime(value as string))) {
    out.push(`${field}: time is yyyy-mm-dd hh:mm:ss +00:00`);
  }
}

/** RE2 has no look-around and no back-references; `(?i)` at the start is the case flag. */
function compileRegex(pattern: string): RegExp | null {
  let source = pattern;
  let flags = "";
  if (source.startsWith("(?i)")) {
    source = source.slice(4);
    flags = "i";
  }
  if (/\(\?[=!<]/.test(source) || /\\[1-9]/.test(source)) return null;
  try {
    return new RegExp(source, flags);
  } catch {
    return null;
  }
}

function parseTime(value: string): number {
  const iso = value.replace(" +00:00", "Z").replace(" ", "T");
  return Date.parse(iso);
}

/** Problems of one request, in the provider's terms. */
function problems(
  kind: EndpointKind,
  body: Record<string, unknown>,
  token: TokenPayload | "bad" | null,
): string[] {
  const endpoint = ENDPOINTS[kind];
  const out: string[] = [];
  for (const key of Object.keys(body)) {
    if (!endpoint.fields.has(key)) out.push(`unknown field ${key}`);
  }
  const target = body.target;
  if (typeof target !== "string" || target === "") {
    out.push("target is required");
  } else if (/^https?:\/\//.test(target)) {
    if (kind === "pages") out.push("domain_pages takes a domain, not a page");
  } else if (target.startsWith("www.") || target.includes("/")) {
    out.push("a domain target has no www and no path");
  }
  for (const name of ["limit", "offset"] as const) {
    const value = body[name];
    if (value !== undefined && !Number.isInteger(value)) {
      out.push(`${name} is an integer`);
    }
  }
  const limit = (body.limit as number | undefined) ?? 100;
  if (limit < 1 || limit > MAX_LIMIT) out.push("limit is 1 to 1000");
  const offset = (body.offset as number | undefined) ?? 0;
  if (offset < 0 || offset > MAX_OFFSET) out.push("offset is 0 to 20000");
  if (
    body.rank_scale !== undefined &&
    body.rank_scale !== "one_hundred" &&
    body.rank_scale !== "one_thousand"
  ) {
    out.push("unknown rank_scale");
  }
  if (
    body.backlinks_status_type !== undefined &&
    !["all", "live", "lost"].includes(body.backlinks_status_type as string)
  ) {
    out.push("unknown backlinks_status_type");
  }
  if (
    body.mode !== undefined &&
    !["as_is", "one_per_domain", "one_per_anchor"].includes(body.mode as string)
  ) {
    out.push("unknown mode");
  }
  if (body.include_subdomains !== undefined) {
    if (typeof body.include_subdomains !== "boolean") {
      out.push("include_subdomains is a boolean");
    }
  }
  for (const name of ["filters", "backlinks_filters"] as const) {
    if (body[name] === undefined) continue;
    const leaves = leavesOf(body[name]);
    if (leaves === null) {
      out.push(`${name} is not a filter expression`);
      continue;
    }
    if (leaves.length > MAX_CONDITIONS) {
      out.push(`${name}: 1 to ${MAX_CONDITIONS} conditions`);
    }
    // `backlinks_filters` narrow the links, `filters` the rows of the table.
    const fields = name === "filters" ? endpoint.filterFields : LINK_FIELDS;
    for (const leaf of leaves) validateLeaf(leaf, fields, out);
  }
  if (body.order_by !== undefined) {
    const rules = body.order_by;
    if (!Array.isArray(rules) || rules.length === 0) {
      out.push("order_by is a list");
    } else {
      if (rules.length > MAX_ORDER_RULES) out.push("3 order_by rules at most");
      for (const rule of rules) {
        const [field, dir] =
          typeof rule === "string" ? rule.split(",") : [undefined, undefined];
        if (
          field === undefined ||
          endpoint.orderFields[field] === undefined ||
          (dir !== "asc" && dir !== "desc")
        ) {
          out.push(`order_by rule ${String(rule)} is not valid`);
        }
      }
    }
  }
  if (body.search_after_token !== undefined) {
    if (token === "bad" || token === null) {
      out.push("search_after_token is not valid");
    } else if (body.offset !== undefined && body.offset !== 0) {
      out.push("offset cannot go with search_after_token");
    } else if (token.fingerprint !== fingerprintOf(body)) {
      out.push("all other parameters must match the previous request");
    }
  }
  return out;
}

/** The sort values of the last row served: what the next block starts after. */
type TokenPayload = { fingerprint: string; after: unknown[] };

function fingerprintOf(body: Record<string, unknown>): string {
  const { search_after_token: _t, offset: _o, ...rest } = body;
  return createHash("sha256").update(JSON.stringify(rest)).digest("hex");
}

function readToken(value: unknown): TokenPayload | "bad" | null {
  if (value === undefined) return null;
  if (typeof value !== "string") return "bad";
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString());
    if (
      typeof parsed?.fingerprint === "string" &&
      Array.isArray(parsed?.after)
    ) {
      return parsed as TokenPayload;
    }
  } catch {
    // not a token
  }
  return "bad";
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function comparable(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "");
}

/** The links that point at the request's target. */
function linksToTarget(
  links: FakeLink[],
  body: Record<string, unknown>,
): FakeLink[] {
  const target = body.target as string;
  if (/^https?:\/\//.test(target)) {
    return links.filter((l) => comparable(l.url_to) === comparable(target));
  }
  const wide = body.include_subdomains !== false;
  return links.filter((l) => {
    const host = hostOf(l.url_to).replace(/^www\./, "");
    return host === target || (wide && host.endsWith(`.${target}`));
  });
}

function valueAt(row: Record<string, unknown>, field: string): unknown {
  let current: unknown = row;
  for (const part of field.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function likeToRegex(pattern: string, flags: string): RegExp {
  const source = pattern
    .split("%")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`, flags);
}

function holds(
  row: Record<string, unknown>,
  [field, operator, expected]: Leaf,
  fields: Record<string, FieldType>,
): boolean {
  const actual = valueAt(row, field);
  const type = fields[field]!;
  if (actual === undefined || actual === null) {
    // A missing value matches only a "not" or `<>` test.
    return operator === "<>" || operator.startsWith("not_");
  }
  const left = type === "datetime" ? parseTime(String(actual)) : actual;
  const right = (value: unknown) =>
    type === "datetime" ? parseTime(String(value)) : value;
  switch (operator) {
    case "=":
      return left === right(expected);
    case "<>":
      return left !== right(expected);
    case "<":
      return (left as number) < (right(expected) as number);
    case "<=":
      return (left as number) <= (right(expected) as number);
    case ">":
      return (left as number) > (right(expected) as number);
    case ">=":
      return (left as number) >= (right(expected) as number);
    case "in":
      return (expected as unknown[]).includes(left);
    case "not_in":
      return !(expected as unknown[]).includes(left);
    case "like":
      return likeToRegex(expected as string, "").test(String(left));
    case "not_like":
      return !likeToRegex(expected as string, "").test(String(left));
    case "ilike":
      return likeToRegex(expected as string, "i").test(String(left));
    case "not_ilike":
      return !likeToRegex(expected as string, "i").test(String(left));
    // A partial match, as at the provider: anchors are the caller's job.
    case "regex":
      return compileRegex(expected as string)!.test(String(left));
    case "not_regex":
      return !compileRegex(expected as string)!.test(String(left));
    default:
      return false;
  }
}

/** `a and b or c and d`: and binds tighter than or. */
function matches(
  row: Record<string, unknown>,
  expression: unknown,
  fields: Record<string, FieldType>,
): boolean {
  if (expression === undefined) return true;
  const list = expression as unknown[];
  if (typeof list[0] === "string") return holds(row, list as Leaf, fields);
  let any = false;
  let all = true;
  for (const [i, part] of list.entries()) {
    if (i % 2 === 1) {
      if (part === "or") {
        any ||= all;
        all = true;
      }
      continue;
    }
    const inner = Array.isArray(part) && typeof part[0] === "string";
    all &&= inner
      ? holds(row, part as Leaf, fields)
      : matches(row, part, fields);
  }
  return any || all;
}

function orderRules(rules: unknown): { field: string; sign: number }[] {
  return (Array.isArray(rules) ? rules : []).map((rule) => {
    const [field, dir] = String(rule).split(",");
    return { field: field!, sign: dir === "asc" ? 1 : -1 };
  });
}

/** Compares two rows' sort values; 0 when they tie on every rule. */
function compareKeys(
  a: unknown[],
  b: unknown[],
  rules: { field: string; sign: number }[],
): number {
  for (const [i, { field, sign }] of rules.entries()) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (x === undefined || x === null) return 1;
    if (y === undefined || y === null) return -1;
    const xv = field.endsWith("first_seen") ? parseTime(String(x)) : x;
    const yv = field.endsWith("first_seen") ? parseTime(String(y)) : y;
    if (xv === yv) continue;
    return (xv! < yv! ? -1 : 1) * sign;
  }
  return 0;
}

function sortKey(
  row: Record<string, unknown>,
  rules: { field: string }[],
): unknown[] {
  return rules.map(({ field }) => valueAt(row, field) ?? null);
}

/** Ties on every rule come back in the other order on every second call. */
function ordered<T extends Record<string, unknown>>(
  rows: T[],
  rules: unknown,
  call: number,
): T[] {
  const parsed = orderRules(rules);
  const flip = call % 2 === 0 ? 1 : -1;
  const indexed = rows.map((row, index) => ({ row, index }));
  indexed.sort(
    (a, b) =>
      compareKeys(sortKey(a.row, parsed), sortKey(b.row, parsed), parsed) ||
      flip * (a.index - b.index),
  );
  return indexed.map(({ row }) => row);
}

/** The name a referring domain is counted under: the main domain of a host. */
function mainDomain(host: string): string {
  const labels = host.split(".");
  const two = labels.slice(-2).join(".");
  const take = /^(co|com|org|net|ac)\.(uk|au|nz|jp|br)$/.test(two) ? 3 : 2;
  return labels.slice(-take).join(".");
}

function avg(values: number[]): number {
  return values.length === 0
    ? 0
    : Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

function minTime(values: string[]): string {
  return [...values].sort((a, b) => parseTime(a) - parseTime(b))[0]!;
}

export function createTablesFakeProvider(): TablesFake {
  const base = createFakeProvider();
  const fake = base as TablesFake;
  fake.links = defaultLinks();
  fake.pageStatus = {};
  fake.pagesWithoutLinks = [];
  fake.bloatBytes = 0;
  fake.tableCalls = 0;
  fake.failCall = {};
  fake.timeoutCall = new Set();
  fake.emptyCall = new Set();
  fake.totalCountReportsRest = false;
  fake.shiftRows = 0;
  fake.tokensIssued = 0;

  const baseReset = base.reset;
  fake.reset = () => {
    baseReset();
    fake.links = defaultLinks();
    fake.pageStatus = {};
    fake.pagesWithoutLinks = [];
    fake.bloatBytes = 0;
    fake.tableCalls = 0;
    fake.failCall = {};
    fake.timeoutCall = new Set();
    fake.emptyCall = new Set();
    fake.totalCountReportsRest = false;
    fake.shiftRows = 0;
    fake.tokensIssued = 0;
  };

  const baseTransport = base.transport;
  fake.transport = async (request) => {
    const path = new URL(request.url).pathname;
    const kind = kindOf(path);
    if (kind === null) return baseTransport(request);

    const body = (
      JSON.parse(request.body ?? "[]") as Record<string, unknown>[]
    )[0]!;
    const record: Sent = { path, body };
    const wrap = (status: number, cost: number, result: unknown[] | null) => ({
      status: 200,
      json: {
        status_code: 20000,
        cost,
        tasks: [
          {
            id: `task-${fake.sent.length}`,
            status_code: status,
            cost,
            result,
          },
        ],
      },
    });

    const token = readToken(body.search_after_token);
    if (problems(kind, body, token).length > 0) {
      fake.refused.push(record);
      return wrap(40501, 0, null);
    }
    fake.sent.push(record);
    const call = fake.tableCalls++;
    if (fake.beforeAnswer) await fake.beforeAnswer();
    if (fake.timeoutNext || fake.timeoutCall.has(call)) {
      fake.timeoutNext = false;
      throw new DataForSeoTransportError("timeout", "timed out", null, path);
    }
    if (fake.notActivated) return wrap(40204, 0, null);
    const failure = fake.failCall[call];
    if (failure !== undefined) return wrap(failure, TASK_USD, null);
    if (fake.emptyCall.has(call)) return wrap(40102, 0, null);

    const status = (body.backlinks_status_type as string | undefined) ?? "live";
    const inScope = linksToTarget(fake.links, body).filter(
      (l) =>
        status === "all" ||
        (status === "live" ? !l.is_lost : l.is_lost === true),
    );
    const limit = (body.limit as number | undefined) ?? 100;
    const offset = (body.offset as number | undefined) ?? 0;
    const entry = ENDPOINTS[kind];

    let rows: Record<string, unknown>[];
    if (kind === "links") {
      const withGroups = inScope.map((l) => ({
        ...l,
        group_count: inScope.filter((o) => o.domain_from === l.domain_from)
          .length,
      }));
      const filtered = withGroups.filter((l) =>
        matches(l, body.filters, LINK_FIELDS),
      );
      let sorted = ordered(filtered, body.order_by ?? ["rank,desc"], call);
      if (body.mode === "one_per_domain") {
        const seen = new Set<string>();
        sorted = sorted.filter((l) => {
          const domain = l.domain_from as string;
          if (seen.has(domain)) return false;
          seen.add(domain);
          return true;
        });
      }
      rows = sorted;
    } else {
      const narrowed = inScope.filter((l) =>
        matches({ ...l }, body.backlinks_filters, LINK_FIELDS),
      );
      rows =
        kind === "domains"
          ? domainRows(narrowed, fake)
          : pageRows(narrowed, fake);
      rows = ordered(
        rows.filter((r) => matches(r, body.filters, entry.filterFields)),
        body.order_by ?? ["rank,desc"],
        call,
      );
    }

    const total = rows.length;
    let start = offset;
    if (token && token !== "bad") {
      // Everything up to and including the token's sort values is behind.
      const rules = orderRules(body.order_by ?? ["rank,desc"]);
      const next = rows.findIndex(
        (row) => compareKeys(sortKey(row, rules), token.after, rules) > 0,
      );
      start = next === -1 ? total : Math.max(0, next - fake.shiftRows);
    }
    const slice = rows.slice(start, start + limit);
    if (total === 0) return wrap(40102, 0, null);

    const items = slice.map((row) =>
      kind === "links"
        ? linkItem(row as unknown as FakeLink & { group_count: number }, fake)
        : row,
    );
    const next = start + slice.length;
    const result: Record<string, unknown> = {
      target: body.target,
      total_count: fake.totalCountReportsRest ? total - start : total,
      items_count: items.length,
      items,
    };
    if (kind === "links") {
      result.mode = body.mode ?? "as_is";
      if (next < total) {
        fake.tokensIssued++;
        result.search_after_token = Buffer.from(
          JSON.stringify({
            fingerprint: fingerprintOf(body),
            after: sortKey(
              slice.at(-1)!,
              orderRules(body.order_by ?? ["rank,desc"]),
            ),
          } satisfies TokenPayload),
        ).toString("base64url");
      }
    }
    return wrap(20000, TASK_USD + ROW_USD * items.length, [result]);
  };
  return fake;
}

function linkItem(
  link: FakeLink & { group_count: number },
  fake: TablesFake,
): Record<string, unknown> {
  const item: Record<string, unknown> = { type: "backlink", ...link };
  if (fake.bloatBytes > 0) {
    // The real answer carries context text and keyword lists a table never reads.
    item.text_pre = "x".repeat(Math.floor(fake.bloatBytes / 2));
    item.text_post = "y".repeat(Math.floor(fake.bloatBytes / 2));
    item.semantic_location = "article";
    item.ranked_keywords_info = { page_from_keywords_count_top_3: 3 };
  }
  return item;
}

function domainRows(
  links: FakeLink[],
  _fake: TablesFake,
): Record<string, unknown>[] {
  const byDomain = new Map<string, FakeLink[]>();
  for (const link of links) {
    const domain = mainDomain(link.domain_from);
    byDomain.set(domain, [...(byDomain.get(domain) ?? []), link]);
  }
  return [...byDomain.entries()].map(([domain, group]) => ({
    type: "backlinks_referring_domain",
    domain,
    rank: Math.max(...group.map((l) => l.domain_from_rank)),
    backlinks: group.length,
    first_seen: minTime(group.map((l) => l.first_seen)),
    backlinks_spam_score: avg(group.map((l) => l.backlink_spam_score)),
    broken_backlinks: group.filter((l) => l.is_broken).length,
    broken_pages: new Set(group.filter((l) => l.is_broken).map((l) => l.url_to))
      .size,
    referring_pages: new Set(group.map((l) => l.url_from)).size,
  }));
}

function pageRows(
  links: FakeLink[],
  fake: TablesFake,
): Record<string, unknown>[] {
  const byPage = new Map<string, FakeLink[]>();
  for (const link of links) {
    byPage.set(link.url_to, [...(byPage.get(link.url_to) ?? []), link]);
  }
  const rows = [...byPage.entries()].map(([page, group]) => ({
    type: "backlinks_domain_page",
    page,
    status_code: fake.pageStatus[page] ?? 200,
    page_summary: {
      backlinks: group.length,
      referring_domains: new Set(group.map((l) => l.domain_from)).size,
      rank: Math.max(...group.map((l) => l.rank)),
      broken_backlinks: group.filter((l) => l.is_broken).length,
      first_seen: minTime(group.map((l) => l.first_seen)),
    },
  }));
  for (const known of fake.pagesWithoutLinks) {
    if (byPage.has(known.page)) continue;
    rows.push({
      type: "backlinks_domain_page",
      page: known.page,
      status_code: known.status,
      page_summary: {
        backlinks: 0,
        referring_domains: 0,
        rank: 0,
        broken_backlinks: 0,
        first_seen: "2025-01-01 00:00:00 +00:00",
      },
    });
  }
  return rows;
}

/** Six domains with three links each, to three pages of example.com. */
export function defaultLinks(): FakeLink[] {
  const pages = [
    "https://example.com/",
    "https://example.com/a",
    "https://example.com/b",
  ];
  return [
    ...linksFrom("alpha.org", 3, { domain_from_rank: 60, rank: 30 }, pages),
    ...linksFrom("beta.org", 3, { domain_from_rank: 55, rank: 25 }, pages),
    ...linksFrom("gamma.net", 3, { domain_from_rank: 40, rank: 20 }, pages),
    ...linksFrom("delta.net", 3, { domain_from_rank: 30, rank: 15 }, pages),
    ...linksFrom("epsilon.io", 3, { domain_from_rank: 20, rank: 10 }, pages),
    ...linksFrom(
      "spam.biz",
      3,
      { domain_from_rank: 5, rank: 2, backlink_spam_score: 80 },
      pages,
    ),
  ];
}
