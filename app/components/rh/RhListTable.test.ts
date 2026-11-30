import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) =>
  readFileSync(resolve(import.meta.dirname, name), "utf8");

describe("list card", () => {
  const card = read("RhListTable.vue");

  it("keeps the caller's class on the card, not on the table", () => {
    expect(card).toContain(':class="$attrs.class"');
    expect(card).toContain('v-bind="tableAttrs()"');
    expect(card).not.toContain('v-bind="$attrs"');
  });

  it("keeps absolute elements of the table inside its scroll box", () => {
    const boxes = card.match(/class="[^"]*overflow-x-auto[^"]*"/g) ?? [];

    expect(boxes).toEqual(['class="relative overflow-x-auto"']);
    /* The reason: the header holds an absolutely positioned element. */
    expect(read("../app/PrototypeDataTable.vue")).toContain('class="sr-only"');
  });

  it("draws no rows and no footer while not ready", () => {
    expect(card).toContain("(ready.value ? props.rows : [])");
    expect(card).toContain('v-if="pageSize > 0 && shownRows.length > 0"');
  });

  it("lets the table slice, so sorting covers every filtered row", () => {
    const table = read("../app/PrototypeDataTable.vue");

    expect(card).toContain(':page-size="pageSize || undefined"');
    expect(table).toContain("return sortedRows.value.slice(");
    expect(table).toContain('emit("sortChange");');
  });

  it("keeps the focus on a pager button at either end", () => {
    const pager = read("RhPager.vue");

    expect(pager).toContain(':aria-disabled="atStart"');
    expect(pager).toContain(':aria-disabled="atEnd"');
    expect(pager).toContain(':aria-label="previousLabel"');
    expect(pager).toContain(':aria-label="nextLabel"');
  });
});
