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
    // A bare `if (!sortState.value.columnKey) return props.rows` would bypass
    // the pinning entirely on first render, so the early return must also
    // check for pinned rows before bailing out.
    expect(component()).toContain(
      "if (!sortState.value.columnKey && !hasPinned) {",
    );
  });

  it("accepts an initial sort so a page can choose its own default", () => {
    expect(component()).toContain("initialSort?:");
  });
});

describe("PrototypeDataTable row links", () => {
  const component = () =>
    readFileSync("app/components/app/PrototypeDataTable.vue", "utf8");

  it("offers an href-based row link mode", () => {
    expect(component()).toContain("rowHref?:");
    expect(component()).toContain("linkColumnKey?:");
  });

  it("renders a real anchor filling its own cell in link mode", () => {
    // inset-0 resolves against the positioned <td>, so the target is the link
    // column's cell — a <tr> cannot be a positioning context in a table.
    const source = component();
    expect(source).toContain("<NuxtLink");
    expect(source).toContain("absolute inset-0");
    expect(source).toContain("column.key === anchorColumnKey ? 'relative'");
  });

  it("drops the tr link role when the anchor carries the navigation", () => {
    // role="link" on a <tr> costs the row/column semantics screen readers
    // rely on; an anchor inside a cell keeps them.
    expect(component()).toContain("anchorMode ? undefined :");
  });

  it("keeps the legacy click-to-navigate mode for callers passing row-to", () => {
    expect(component()).toContain("rowTo?:");
    expect(component()).toContain("navigateToRow");
  });
});

describe("PrototypeDataTable pinned-first rows", () => {
  const source = readFileSync(
    "app/components/app/PrototypeDataTable.vue",
    "utf8",
  );

  it("declares a rowSortsFirst prop mirroring rowSortsLast", () => {
    expect(source).toContain("rowSortsFirst?: (row: DataRow) => boolean");
  });

  it("applies pinning before the sorted comparison, so the pinned row is first in the DOM", () => {
    expect(source).toContain("props.rowSortsFirst?.(left.row)");
    expect(source).toContain("props.rowSortsFirst?.(right.row)");
    expect(source).toContain(
      "if (leftFirst !== rightFirst) return leftFirst ? -1 : 1;",
    );
  });

  it("still sorts when rowSortsFirst is the only reason to reorder", () => {
    expect(source).toContain(
      "const hasPinned = Boolean(props.rowSortsLast || props.rowSortsFirst);",
    );
  });
});

describe("PrototypeDataTable list look", () => {
  const component = () =>
    readFileSync("app/components/app/PrototypeDataTable.vue", "utf8");

  it("keeps cells on one line in the rh look only", () => {
    expect(component()).toContain("'px-3.5 py-2.5 text-sm whitespace-nowrap'");
    expect(component()).toContain(": 'px-4 py-2 text-[13px]',");
  });

  it("cuts off long cells with a title, only in the rh look", () => {
    expect(component()).toContain("isRh.value && column.clip ?");
    expect(component()).toContain('class="rh-clip rh-clip-min"');
    /* The cell text and, in anchor mode, the link covering it. */
    expect(component().split(':title="clipTitle(row, column)"')).toHaveLength(
      3,
    );
  });

  it("shows a cut-off text in full on keyboard focus of its row", () => {
    const css = readFileSync("app/assets/css/tailwind.css", "utf8");

    expect(css).toContain("tr:focus-visible .rh-clip,");
    expect(css).toContain("tr:has(:focus-visible) .rh-clip,");
    expect(css).toContain("max-width: 22rem;");
    expect(css).toContain("min-width: 12rem;");
  });
});

describe("PrototypeDataTable column groups", () => {
  const render = async (props: Record<string, unknown>) => {
    const { loadSfc, renderToString, vue } =
      await import("../../test/load-sfc");
    const compareTableCellValues = (
      await import("../../utils/prototype-data-table-sort")
    ).compareTableCellValues;
    const Table = await loadSfc("app/components/app/PrototypeDataTable.vue", {
      modules: {
        "~/utils/prototype-data-table-sort": { compareTableCellValues },
      },
      globals: {
        ref: vue.ref,
        computed: vue.computed,
        navigateTo: () => {},
      },
      render: true,
    });
    return renderToString(vue.createSSRApp(Table as never, props));
  };

  const columns = [
    { key: "query", label: "Query" },
    { key: "gClicks", label: "Clicks", group: "Google" },
    { key: "gCtr", label: "CTR", group: "Google" },
    { key: "bClicks", label: "Clicks", group: "Bing" },
    { key: "change", label: "Change" },
  ];

  it("draws group headings over their columns and spans the others", async () => {
    const html = await render({ columns, rows: [], appearance: "rh" });

    expect(html.match(/<tr/g)?.length).toBe(3);
    expect(html).toContain('colspan="2"');
    expect(html).toContain("Google");
    expect(html).toContain("Bing");
    /* "Query" and "Change" span both header rows. */
    expect(html.match(/rowspan="2"/g)?.length).toBe(2);
  });

  it("puts a divider before every group after the first column", async () => {
    const html = await render({
      columns,
      rows: [{ query: "a", gClicks: 1, gCtr: 2, bClicks: 3, change: 4 }],
      appearance: "rh",
    });

    /* Heading and first column of each group, and the cell below them:
       Google starts after "Query", Bing after Google's last column. */
    expect(html.match(/border-l border-line/g)?.length).toBe(6);
  });

  it.each(["asc", "desc"] as const)(
    "keeps a row without a value last when sorting %s",
    async (direction) => {
      const html = await render({
        columns: [
          { key: "query", label: "Query" },
          { key: "gClicks", label: "Clicks" },
        ],
        rows: [
          { query: "none", gClicks: "—", gClicksSort: null },
          { query: "low", gClicks: "1", gClicksSort: 1 },
          { query: "high", gClicks: "9", gClicksSort: 9 },
        ],
        sortValueFor: (row: Record<string, unknown>, key: string) =>
          row[`${key}Sort`],
        initialSort: { columnKey: "gClicks", direction },
        nullsLast: true,
        appearance: "rh",
      });

      expect(html.lastIndexOf("none")).toBeGreaterThan(html.indexOf("low"));
      expect(html.lastIndexOf("none")).toBeGreaterThan(html.indexOf("high"));
    },
  );

  it("keeps one header row without groups", async () => {
    const html = await render({
      columns: columns.map(({ key, label }) => ({ key, label })),
      rows: [],
      appearance: "rh",
    });

    expect(html.match(/<tr/g)?.length).toBe(2);
    expect(html).not.toContain('colspan="2"');
  });
});
