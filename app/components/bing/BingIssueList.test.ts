/* The crawl issue list: path, code, decoded problems, inbound links. */
import { beforeAll, describe, expect, it } from "vitest";

import type { BingCrawlIssueRow } from "../../../shared/types/bing";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import { mount, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";

const issue = (patch: Partial<BingCrawlIssueRow> = {}): BingCrawlIssueRow => ({
  url: "https://www.beispiel-studio.de/leistungen/alt-angebot",
  httpCode: 404,
  flags: 4,
  issues: [{ bit: 4, key: "clientError4xx" }],
  inLinks: 14,
  ...patch,
});

let List: unknown;

beforeAll(async () => {
  List = await loadSfc("app/components/bing/BingIssueList.vue", {
    render: true,
    globals: {
      computed: vue.computed,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useRhListLabels: () => vue.ref({}),
    },
    modules: {
      "~/utils/bing-section": await import("../../utils/bing-section"),
      "~/utils/bing-crawl-view": await import("../../utils/bing-crawl-view"),
    },
  });
}, 30_000);

/* Stands in for the list card: a table of the rows, cell slots honoured. */
const ListTable = vue.defineComponent({
  props: ["columns", "rows", "state", "totalText", "emptyText"],
  setup(
    props: {
      columns: { key: string }[];
      rows: Record<string, unknown>[];
      emptyText: string;
    },
    { slots },
  ) {
    return () =>
      props.rows.length === 0
        ? vue.h("p", props.emptyText)
        : vue.h(
            "table",
            props.rows.map((row) =>
              vue.h(
                "tr",
                props.columns.map((column) =>
                  vue.h(
                    "td",
                    (slots[`cell-${column.key}`]?.({ row }) as never) ??
                      String(row[column.key]),
                  ),
                ),
              ),
            ),
          );
  },
});

const render = (issues: BingCrawlIssueRow[]) =>
  mount(
    List,
    () => ({ issues, state: "ready" }),
    (app) => {
      uiKit(app);
      app.component("RhListTable", ListTable);
    },
  );

describe("BingIssueList", () => {
  it("shows the page as a path with its code, problem and inbound links", () => {
    const text = textOf(render([issue()]));

    expect(text).toContain("/leistungen/alt-angebot");
    expect(text).not.toContain("beispiel-studio.de");
    expect(text).toContain("404");
    expect(text).toContain("Clientfehler (4xx)");
    expect(text).toContain("14");
  });

  it("names an unmapped flag by its bit and shows a dash for none", () => {
    const text = textOf(
      render([
        issue({
          url: "https://www.beispiel-studio.de/a",
          issues: [{ bit: 64, key: "unknown" }],
        }),
        issue({
          url: "https://www.beispiel-studio.de/b",
          httpCode: null,
          issues: [],
          inLinks: null,
        }),
      ]),
    );

    expect(text).toContain("unbekannt (64)");
    expect(text).toContain("—");
  });

  it("joins several flags of one page", () => {
    const text = textOf(
      render([
        issue({
          issues: [
            { bit: 1, key: "redirect301" },
            { bit: 16, key: "blockedByRobots" },
          ],
        }),
      ]),
    );
    expect(text).toContain(
      "Dauerhafte Weiterleitung, Von robots.txt blockiert",
    );
  });

  it("says there are no issues for an empty snapshot", () => {
    expect(textOf(render([]))).toContain("Keine Crawl-Probleme.");
  });
});
