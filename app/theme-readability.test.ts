import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Both themes are reachable (light follows the system), so a text colour from
 * the fixed Tailwind palette is only readable in one of them. Such a class
 * needs a `dark:` counterpart next to it; otherwise use a token (text-green,
 * text-success, text-warning ...), which follows the theme.
 */
const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
/* A bare class: no variant prefix such as `dark:` or `hover:` in front. */
const FIXED_TEXT = new RegExp(
  `(?<![\\w:-])text-(?:${PALETTE})-\\d{2,3}(?:/\\d+)?(?![\\w-])`,
);

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(vue|ts)$/.test(entry) && !/\.test\.ts$/.test(entry)
      ? [path]
      : [];
  });

/** Every quoted string: class attributes and class names built in script. */
const strings = (source: string) =>
  source.match(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g) ?? [];

describe("text stays readable in both themes", () => {
  it("recognises a fixed palette class only without a variant", () => {
    expect(FIXED_TEXT.test("bg-red-bg text-red-200")).toBe(true);
    expect(FIXED_TEXT.test("text-emerald-500 text-sm")).toBe(true);
    expect(FIXED_TEXT.test("dark:text-amber-200")).toBe(false);
    expect(FIXED_TEXT.test("text-red bg-red-bg text-blue-ink")).toBe(false);
  });

  it("uses no fixed palette text colour without a dark counterpart", () => {
    const offenders = sources("app").flatMap((path) =>
      strings(readFileSync(path, "utf8"))
        .filter((text) => FIXED_TEXT.test(text) && !/dark:text-/.test(text))
        .map((text) => `${path}: ${text}`),
    );

    expect(offenders).toEqual([]);
  });

  it("mixes the foreground into metric colours that are used as text", () => {
    for (const path of [
      "app/components/app/ChartSeriesLegend.vue",
      "app/components/app/PrototypeTrendChart.vue",
    ]) {
      expect(readFileSync(path, "utf8")).toContain("seriesInk(");
    }
    expect(readFileSync("app/utils/series-ink.ts", "utf8")).toContain(
      "var(--fg)",
    );
  });
});
