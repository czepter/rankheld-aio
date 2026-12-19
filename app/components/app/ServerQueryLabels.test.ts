/* The day's drivers and the page's queries show the server's two German bucket
   labels in the app's language, and keep the raw value for links. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as dayModel from "../../utils/day-detail-model";
import * as format from "~~/shared/utils/detail-format";
import * as queryLabels from "../../utils/query-label";
import * as delta from "~~/shared/utils/rh-delta";
import * as prototypeFormat from "../../utils/prototype-format";
import * as queryPaths from "../../../shared/utils/project-keyword-query-paths";
import { englishT, germanT } from "../../test/locale-t";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

type Translate = typeof germanT;

async function render(
  name: string,
  props: Record<string, unknown>,
  t: Translate,
  view = "split",
) {
  const component = await loadSfc(`app/components/app/${name}.vue`, {
    modules: {
      "~/utils/day-detail-model": dayModel,
      "~~/shared/utils/detail-format": format,
      "~/utils/query-label": queryLabels,
      "~~/shared/utils/rh-delta": delta,
      "~/utils/prototype-format": prototypeFormat,
      "~~/shared/utils/project-keyword-query-paths": queryPaths,
    },
    globals: {
      computed: vue.computed,
      /* The view switch starts in the view under test. */
      ref: (value: unknown) => vue.ref(value === "split" ? view : value),
      useI18n: () => ({ t }),
      useLocalePath: () => (path: string) => path,
      resolveComponent: () => "a",
    },
    render: true,
  });
  const app = vue.createSSRApp(component, props);
  app.config.globalProperties.$t = t as never;
  app.component("AppTableScroll", {
    setup:
      (_props: object, { slots }: { slots: { default?: () => unknown } }) =>
      () =>
        vue.h("div", slots.default?.() as never),
  });
  app.component("NuxtLink", {
    props: ["to"],
    setup:
      (
        props: Record<string, unknown>,
        { slots }: { slots: { default?: () => unknown } },
      ) =>
      () =>
        vue.h("a", { href: props.to }, slots.default?.() as never),
  });
  for (const child of ["RhMetricSeg", "RhChip", "Icon", "AppRankDeltaCell"]) {
    app.component(child, { render: () => null });
  }
  return renderToString(app);
}

/** What a reader gets: the text and the hover titles, without comments. */
const shown = (html: string) =>
  html.replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ");

const driver = {
  query: "Anonymisierte Queries",
  pageId: null,
  pageUrl: null,
  clicks: 3,
  clicksDelta7d: 1,
  impressions: 30,
  impressionsDelta7d: 2,
  ctr: 0.1,
  isAnonymized: true,
};

describe("DayDetailDrivers", () => {
  const props = {
    rows: [driver],
    queryLink: () => "/query",
    pageLink: () => null,
  };

  it.each(["split", "grouped"])(
    "names the anonymized row in the app's language (%s)",
    async (view) => {
      const english = shown(
        await render("DayDetailDrivers", props, englishT, view),
      );
      const german = shown(
        await render("DayDetailDrivers", props, germanT, view),
      );

      expect(english).toContain('title="Anonymized queries"');
      expect(english).toMatch(/>\s*Anonymized queries\s*</);
      expect(english).not.toContain("Anonymisierte");
      expect(german).toContain('title="Anonymisierte Queries"');
      expect(german).toMatch(/>\s*Anonymisierte Queries\s*</);
      /* The bucket still has no query page of its own. */
      expect(english).not.toContain('href="/query"');
    },
  );
});

describe("PageDetailQueries", () => {
  const props = {
    projectId: "p1",
    filterQueryString: "period=28d",
    ignoresCountry: false,
    queries: [
      {
        id: "kq1",
        query: "Nicht zugeordnet",
        clicks: 4,
        impressions: 40,
        ctr: 10,
        position: null,
        change: null,
      },
    ],
  };

  it("names the unassigned row in the app's language", async () => {
    const english = shown(await render("PageDetailQueries", props, englishT));
    const german = shown(await render("PageDetailQueries", props, germanT));

    expect(english).toContain('title="Unassigned"');
    expect(english).toMatch(/>\s*Unassigned\s*</);
    expect(english).not.toContain("Nicht zugeordnet");
    expect(german).toContain('title="Nicht zugeordnet"');
    expect(german).toMatch(/>\s*Nicht zugeordnet\s*</);
  });

  it("builds the row's link from the server's value", async () => {
    const english = shown(await render("PageDetailQueries", props, englishT));
    const german = shown(await render("PageDetailQueries", props, germanT));
    const href = (html: string) => /href="([^"]+)"/.exec(html)?.[1];

    expect(href(english)).toBeDefined();
    expect(href(english)).toBe(href(german));
  });
});

/* The pages need Nuxt to run, so these read their source. */
describe("the other places that show a query's name", () => {
  const read = (path: string) =>
    readFileSync(path, "utf8").replace(/\s+/g, " ");

  it("labels the day's largest gain and loss", () => {
    expect(
      read("app/pages/project/[project]/daily-performance/[date].vue"),
    ).toContain("value: `${driverLabel(t, row)} (");
  });

  it("labels the keyword page's title and related queries", () => {
    const view = read("app/components/app/KeywordDetailView.vue");

    expect(view).toContain(':title="heading"');
    expect(view).toContain("useHead({ title: () => heading.value })");
    expect(view).toContain("label: queryLabel(t, row.query),");
    expect(view).toContain("query: queryLabel(t, queryDetail.query ?? ''),");
    /* A new note links the keyword itself, not its translated label. */
    expect(view).toContain(':keywords="[title]"');
  });

  it("labels the keyword group's members and match preview", () => {
    expect(
      read("app/pages/project/[project]/search-console/groups/[groupId].vue"),
    ).toContain("name: queryLabel(t, member.query),");
    expect(read("app/components/app/KeywordGroupForm.vue")).toContain(
      "preview.value.matched.map((match) => queryLabel(t, match.query))",
    );
  });
});
