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

describe("PrototypeDataTable sorting hooks", () => {
  const component = () =>
    readFileSync("app/components/app/PrototypeDataTable.vue", "utf8");

  it("lets a caller supply a sort value separate from the displayed value", () => {
    expect(component()).toContain("sortValueFor?:");
    expect(component()).toContain("props.sortValueFor?.(row, columnKey)");
  });

  it("pins flagged rows to the end regardless of sort direction", () => {
    expect(component()).toContain("rowSortsLast?:");
    expect(component()).toContain("if (leftLast !== rightLast)");
  });

  it("keeps pinned rows last even when no column is sorted", () => {
    // A bare `if (!sortState.columnKey) return props.rows` would bypass the
    // pinning entirely on first render.
    expect(component()).not.toContain("if (!sortState.columnKey) {\n    return props.rows;\n  }");
  });

  it("accepts an initial sort so a page can choose its own default", () => {
    expect(component()).toContain("initialSort?:");
  });
});
