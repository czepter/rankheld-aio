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

/**
 * Red and green are small text in tables: plain, on their own tints, in chips
 * and in tinted or hovered rows. Both themes must keep WCAG AA (4.5:1) on all
 * of these. The values are read from the tokens, so a lighter token fails here.
 */
describe("red and green text reaches 4.5:1", () => {
  type Rgb = number[];

  const css = readFileSync("app/assets/css/tailwind.css", "utf8");

  /** The hex tokens of one theme block, `:root {` or `.dark {`. */
  const tokens = (selector: string) => {
    const block = css.match(
      new RegExp(`^${selector.replace(".", "\\.")} \\{$([\\s\\S]*?)^\\}`, "m"),
    )![1]!;
    return (name: string): Rgb => {
      const hex = block.match(new RegExp(`--${name}: #([0-9a-f]{6});`))?.[1];
      if (!hex) throw new Error(`${selector} has no hex token --${name}`);
      return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    };
  };

  const mix = (top: Rgb, share: number, bottom: Rgb) =>
    top.map((value, i) => value * share + bottom[i]! * (1 - share));

  const luminance = (colour: Rgb) => {
    const [r, g, b] = colour.map((value) => {
      const share = value / 255;
      return share <= 0.04045
        ? share / 12.92
        : ((share + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };

  const contrast = (a: Rgb, b: Rgb) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high! + 0.05) / (low! + 0.05);
  };

  const backgrounds = (token: (name: string) => Rgb, ink: string) => {
    const colour = token(ink);
    const result: Record<string, Rgb> = {
      [`--${ink}-bg`]: token(`${ink}-bg`),
    };
    for (const name of ["card", "surface", "card-2", "raised", "hover"]) {
      result[`--${name}`] = token(name);
    }
    for (const name of ["card", "surface"]) {
      for (const share of [0.1, 0.15]) {
        result[`${share * 100}% tint on --${name}`] = mix(
          colour,
          share,
          token(name),
        );
      }
    }
    /* bg-secondary/40 to /70 rows; --secondary is --raised. */
    for (const share of [0.4, 0.5, 0.6, 0.7]) {
      result[`secondary/${share * 100} on --card`] = mix(
        token("raised"),
        share,
        token("card"),
      );
    }
    return result;
  };

  it("computes the WCAG ratio", () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrast([118, 118, 118], [255, 255, 255])).toBeCloseTo(4.54, 2);
  });

  it("covers text-destructive and text-success, which are the same tokens", () => {
    expect(css).toContain("--destructive: var(--red);");
    expect(css).toContain("--success: var(--green);");
    expect(css).toContain("--secondary: var(--raised);");
  });

  for (const selector of [":root", ".dark"]) {
    for (const ink of ["red", "green"]) {
      it(`keeps --${ink} readable under ${selector}`, () => {
        const token = tokens(selector);
        const failing = Object.entries(backgrounds(token, ink))
          .map(([name, bg]) => [name, contrast(token(ink), bg)] as const)
          .filter(([, ratio]) => ratio < 4.5)
          .map(([name, ratio]) => `${name}: ${ratio.toFixed(2)}`);

        expect(failing).toEqual([]);
      });
    }
  }
});
