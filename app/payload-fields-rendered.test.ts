import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guards against the defect this codebase produces most often: an endpoint
 * computes a field, the client declares it, and nothing ever reads it. It
 * happened repeatedly and was found each time by a person noticing an empty
 * tile, which is the expensive way.
 *
 * What it catches: a field declared in one of the response types below that
 * appears nowhere else in `app/` or `shared/`. Verified against the real
 * cases — it flags all twelve `keywordsTop*Total/Delta`, `pagesTop10Total`,
 * `newKeywords*` and `newPages*` fields the moment nothing reads them, and
 * it flags `queryClicks` and `scannedFrom`.
 *
 * What it does NOT catch, so nobody trusts it too far:
 *
 * - A field some OTHER screen reads. `lcpP75` sat unrendered on the Overall
 *   board for months while the OnPage board and the chart registry both used
 *   it, and this check stays green for exactly that case. "Read somewhere" is
 *   the bar, not "shown here".
 * - A payload with no declared client type at all. The admin queue and
 *   schedule counts were reachable only through the MCP tools and had no
 *   type in `app/`; add the type and they come into scope.
 *
 * A field that genuinely is not for the client belongs in KNOWN_UNUSED with a
 * reason, so the exception is written down rather than silently tolerated.
 */

type AuditTarget = {
  file: string;
  type: string;
  /** What this payload is, for the failure message. */
  label: string;
};

const TARGETS: AuditTarget[] = [
  {
    file: "app/composables/useProjectData.ts",
    type: "ProjectOverviewData",
    label: "GET /api/projects/:cuid/overview",
  },
  {
    file: "app/pages/project/[project]/onpage/index.vue",
    type: "OnpageTrendResponse",
    label: "GET /api/projects/:cuid/onpage-trend",
  },
  {
    file: "app/pages/project/[project]/search-console/index.vue",
    type: "QueryInsights",
    label: "GET /api/projects/:cuid/query-insights",
  },
  {
    file: "shared/types/striking-distance.ts",
    type: "StrikingDistanceResponse",
    label: "GET /api/projects/:cuid/search-console/opportunities",
  },
  {
    file: "shared/types/serp-rankings.ts",
    type: "SerpWindowSummary",
    label: "SERP window summary",
  },
];

/**
 * Fields that are in a response type on purpose without the client reading
 * them. Every entry needs a reason; "we'll get to it" is not one — that is
 * what the failure is for.
 */
const KNOWN_UNUSED: Record<string, string> = {
  // Read through a dynamic key, so the scan cannot see it.
  trend: "consumed as a whole array by the chart, not by field name",
  // Read by the two trend tables the overview no longer has. The endpoint
  // keeps sending them: the MCP tools read the same service.
  queryClicks:
    "denominator of the removed anonymized-queries note on the overview",
  anonymizedQueryClicks:
    "removed anonymized-queries note on the overview; also an MCP field",
  unattributedPageClicks:
    "removed unattributed-pages note on the overview; the pages list has its own",
  topPages: "removed pages-with-trend table on the overview; also an MCP field",
  topQueries:
    "removed queries-with-trend table on the overview; only an unrelated local variable of the old page detail matched it",
  // The client is not the only consumer of these shapes.
  comparisonSummary:
    "previous-window SERP summary; nothing renders it yet — see the audit note in the branch",
};

const ROOTS = ["app", "shared"];
const CODE = /\.(ts|vue)$/;
const SKIP_DIR = new Set([".nuxt", "node_modules", "dist", ".output"]);
const SKIP_FILE = /\.(test|itest)\.ts$|\.snap$/;

const walk = (dir: string, out: string[] = []): string[] => {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIR.has(entry)) continue;

    const path = join(dir, entry);

    if (statSync(path).isDirectory()) {
      walk(path, out);
    } else if (CODE.test(entry) && !SKIP_FILE.test(entry)) {
      out.push(path);
    }
  }

  return out;
};

/** The body of `type <name> = { ... }`, brace-matched. */
const typeBody = (source: string, name: string) => {
  const start = source.search(
    new RegExp(`(export )?type ${name}\\s*=\\s*\\{`, "m"),
  );

  if (start < 0) return null;

  let depth = 0;
  const from = source.indexOf("{", start);

  for (let i = from; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(from, i + 1);
    }
  }

  return null;
};

const FIELD = /^\s*(?:\/\*\*.*\*\/\s*)?([A-Za-z_]\w*)\??:/gm;

const fieldsOf = (body: string) => {
  const names = new Set<string>();

  for (const match of body.matchAll(FIELD)) {
    names.add(match[1] as string);
  }

  return [...names];
};

/**
 * Comments are stripped before scanning. A prose mention of a field — the
 * comment explaining why it exists, say — otherwise counts as a use and
 * hides the very thing this test looks for. Found the hard way: stubbing out
 * `queryClicks` left the comment above it, and the check stayed green.
 */
const stripComments = (text: string) =>
  text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:"'`\w])\/\/[^\n]*/gm, "$1");

const corpus = walk(ROOTS[0] as string)
  .concat(walk(ROOTS[1] as string))
  .map((path) => ({ path, text: stripComments(readFileSync(path, "utf8")) }));

describe("response payload fields reach the interface", () => {
  it.each(TARGETS)("$label ($type)", ({ file, type }) => {
    const source = readFileSync(file, "utf8");
    const body = typeBody(source, type);

    expect(body, `${type} not found in ${file}`).not.toBeNull();

    const declaredOnly = stripComments(source.replace(body as string, ""));
    const unused = fieldsOf(body as string)
      .filter((field) => !(field in KNOWN_UNUSED))
      .filter((field) => {
        const needle = new RegExp(`\\b${field}\\b`);

        return !corpus.some(({ path, text }) =>
          path === file ? needle.test(declaredOnly) : needle.test(text),
        );
      });

    expect(
      unused,
      `declared in ${type} and read nowhere in app/ or shared/. Render it, ` +
        `stop sending it, or add it to KNOWN_UNUSED with a reason.`,
    ).toEqual([]);
  });
});
