/* `text-fg-3` is too weak for text: measured 3.23–3.47:1 in the light theme
   and 3.86–4.39:1 in the dark one, under the 4.5:1 text needs. Text uses
   `text-fg-2` (#5b5b56 light, #b0b0ac dark); only icons (with a `size-*`)
   may stay fg-3. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DIR = "app/components/app";
const FILES = [
  ...readdirSync(DIR)
    .filter((name) => /^Audit.*\.vue$/.test(name))
    .map((name) => `${DIR}/${name}`),
  "app/pages/project/[project]/onpage/audit/index.vue",
  "app/pages/project/[project]/onpage/audit/[runCuid].vue",
  "app/components/rh/RhDetailHeader.vue",
];

describe("audit text contrast", () => {
  it.each(FILES)("%s draws no text in fg-3", (file) => {
    const source = readFileSync(file, "utf8");
    for (const line of source.split("\n")) {
      if (/\btext-fg-3\b/.test(line)) expect(line).toMatch(/size-\d/);
    }
    expect(source).not.toMatch(/placeholder:text-fg-3/);
    expect(source).not.toMatch(/\btext-muted-foreground\/\d+/);
  });
});

/* In Tailwind v4 `outline-none` sets the outline style to none, and
   `outline-2` draws with that style: the focus outline would never show. */
describe("audit focus ring", () => {
  it.each(FILES)("%s does not switch its focus outline off", (file) => {
    const source = readFileSync(file, "utf8");
    for (const [literal] of source.matchAll(/(["'`])(?:(?!\1)[^\n])*\1/g)) {
      if (literal.includes("focus-visible:outline-2")) {
        expect(literal).not.toMatch(/(?<![\w:-])outline-none(?![\w-])/);
      }
    }
  });

  it("gives the start drawer's fields the focus ring of the buttons", () => {
    const source = readFileSync(`${DIR}/AuditStartDrawer.vue`, "utf8");
    const inputClass = /const inputClass =\s*"([^"]+)"/.exec(source)![1]!;
    /* The buttons set no outline of their own; neither do the fields. */
    expect(inputClass).not.toMatch(/\boutline-/);
  });
});
