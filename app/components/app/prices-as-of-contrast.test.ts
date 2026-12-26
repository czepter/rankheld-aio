/* RANKH-133 5: "Preise vom …" in the paid bar is small text; it needs 4.5:1
   on the bar's background in the light and the dark theme. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("app/assets/css/tailwind.css", "utf8");
const bar = readFileSync("app/components/app/PaidActionConfirm.vue", "utf8");

/** The value of a custom property in the first block after `selector`. */
function token(selector: string, name: string): string {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`${selector} not found`);
  const block = css.slice(start, css.indexOf("}", start));
  const match = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!match) throw new Error(`--${name} not found after ${selector}`);
  return match[1]!;
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};

describe("„Preise vom …“ in the paid bar", () => {
  const line = bar.match(/<p[^>]*data-prices-as-of[^>]*>/)?.[0] ?? "";

  it("is set in the secondary text colour on the bar's background", () => {
    expect(line).toContain("text-fg-2");
    expect(bar).toMatch(/data-paid-confirm[\s\S]*?bg-card-2/);
  });

  it.each([
    ["light", "\n:root {"],
    ["dark", "\n.dark {"],
  ])("reaches 4.5:1 in the %s theme", (_theme, selector) => {
    const ratio = contrast(token(selector, "fg-2"), token(selector, "card-2"));
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
});
