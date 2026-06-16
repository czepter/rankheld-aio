import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("PrototypeDataTable value columns", () => {
  it("keeps right-aligned column labels and values right-aligned without wrapping", () => {
    const component = readFileSync(
      "app/components/app/PrototypeDataTable.vue",
      "utf8",
    );

    expect(component).toContain(
      'right: "justify-end text-right whitespace-nowrap"',
    );
    expect(component).toContain('right: "whitespace-nowrap"');
  });

  it("supports styling rendered cell content", () => {
    const component = readFileSync(
      "app/components/app/PrototypeDataTable.vue",
      "utf8",
    );

    expect(component).toContain("cellContentClass?:");
    expect(component).toContain(
      '<span :class="props.cellContentClass?.(row, column)">',
    );
  });
});
