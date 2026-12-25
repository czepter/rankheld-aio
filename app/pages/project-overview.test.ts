import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import de from "../../i18n/locales/de";

const read = (path: string) => readFileSync(path, "utf8");
const page = () => read("app/pages/project/[project]/index.vue");
const clicksCard = () => read("app/components/app/OverviewClicksCard.vue");
const positionCard = () => read("app/components/app/OverviewPositionCard.vue");

describe("property overview layout", () => {
  it("reads from the top: header, source cards, charts, movers, notes", () => {
    const template = page().slice(page().indexOf("<template>"));
    const order = [
      "<RhPageHeader",
      ":title=\"t('nav.groups.searchConsole')\"",
      ":title=\"t('nav.groups.serpTracking')\"",
      ":title=\"t('nav.groups.onpage')\"",
      't("serp.overview.breakdown")',
      "<AppOverviewClicksCard",
      "<AppOverviewPositionCard",
      "moverLists",
      ":title=\"t('overview.notes.title')\"",
    ].map((needle) => template.indexOf(needle));

    expect(order.every((index) => index > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("has no data source strip, metric selection or attention block", () => {
    const source = page();

    for (const gone of [
      "AppSourceStatusStrip",
      "AppMetricBand",
      "AppMetricCard",
      "AppPrototypeTrendChart",
      "AppPrototypeDateRangeFilter",
      "/attention",
      "/api/user/properties",
      "useProjectData(projectId",
    ]) {
      expect(source).not.toContain(gone);
    }
  });

  it("links the actions page", () => {
    expect(page()).toContain("${projectBase}/recommendations`");
    expect(page()).toContain('t("recommendations.title")');
  });

  it("draws no value that has no data behind it", () => {
    const source = page();

    for (const gone of [
      "Sichtbarkeit",
      "Wirkung",
      "Alle Bewegungen",
      "Quota",
    ]) {
      expect(source).not.toContain(gone);
    }
  });

  it("has one chip, and it shows the stored note type", () => {
    expect(page().match(/<RhChip/g)).toHaveLength(1);
    expect(page()).toContain("{{ noteKindLabel(row.kind, t) }}");
  });

  it("names the movers' period in a short qualifier", () => {
    expect(page()).toContain("formatDayRange(");
    expect(page()).toContain('t("overview.movers.basis"');
    expect(de.overview.movers.basis).toBe("{range}, alle Quellen");
    expect(page()).not.toContain("seit letzter Messung");
    expect(page()).toContain('t("overview.movers.none")');
  });

  it("shows the notes page's clicks effect on each note", () => {
    expect(page()).toContain('"annotations/timeline"');
    expect(page()).toContain("clicksAfter(note.clicksWindow, translate)");
    expect(page()).toContain(':value="row.value"');
    expect(page()).toContain(':tone="row.tone"');
  });

  it("opens each mover on a period that contains its movement", () => {
    expect(page()).toMatch(
      /performancePath\(\s*row\.path,\s*moverDetailWindow\(row\.source, windows\),?\s*\)/,
    );
    expect(page()).not.toContain("performancePath(row.path)");
  });

  it("binds each KPI's change and tone, so a rising error count reads red", () => {
    expect(page().match(/:tone="kpi\.tone"/g)).toHaveLength(3);
    expect(page().match(/:change="kpi\.change"/g)).toHaveLength(3);
  });

  it("asks how the SERP request went before it calls the card empty", () => {
    expect(page()).toContain("status: serpStatus");
    expect(page()).toContain(
      "serpCardState(translate, serpStatus.value, serpTrend.value.trend)",
    );
    expect(page()).toContain("{{ serpCard.notice }}");
    // The sentence lives in the helper, behind the status check.
    expect(page()).not.toContain("Noch keine vergleichbaren Messungen");
    expect(read("app/composables/useKeywordRankings.ts")).toContain(
      "return { data, refresh, error, status };",
    );
  });

  it("names no data day and no missing data without Search Console", () => {
    const card = read("app/components/app/OverviewClicksCard.vue");

    expect(page()).not.toContain("data-through");
    expect(page()).toContain(':connected="freshness.gscConnected"');
    expect(card).toContain(
      ':subtitle="formatDayRange(window.startDate, window.endDate)"',
    );
    expect(card).toContain(
      'if (!props.connected) return t("searchConsole.notConnected");',
    );
  });

  it("takes the fixed windows from one helper", () => {
    expect(page()).toContain("overviewWindows(");
    for (const resource of [
      '"overview"',
      '"onpage-trend"',
      '"movers"',
      '"competitors/board"',
      '"annotations"',
    ]) {
      expect(page()).toContain(resource);
    }
    expect(page()).toMatch(
      /useSerpTrend\(\s*projectId,\s*\(\) => windows\.serp,?\s*\)/,
    );
  });

  it("offers to connect Search Console instead of printing zeros", () => {
    expect(page()).toContain("!freshness.value.gscConnected");
    expect(page()).toContain('t("searchConsole.notConnected")');
    // gsc-select needs a connection id; the sync settings start the flow.
    expect(page()).toContain("`${projectBase}/settings/search-console`");
  });

  it("keeps the connection notices and sends + Notiz to the note dialog", () => {
    expect(page()).toContain("missing-refresh-token");
    expect(page()).toContain(
      "const newNotePath = localePath(`${projectBase}/annotations?new=1`);",
    );
    expect(page()).toContain(
      '<RhButton variant="secondary" :to="newNotePath">',
    );
  });

  it("shows the same data as a table under both charts", () => {
    for (const card of [clicksCard(), positionCard()]) {
      expect(card).toContain("<RhSegToggle");
      expect(card).toContain('<table class="rh-table">');
    }
    for (const column of [
      "overview.clicks.day",
      "searchConsole.kpi.clicks",
      "searchConsole.kpi.impressions",
      "searchConsole.kpi.ctr",
    ]) {
      expect(clicksCard()).toContain(`{{ t("${column}") }}`);
    }
    expect(positionCard()).toContain('t("serp.overview.visibility.link")');
    expect(positionCard()).toContain(
      "formatDayRange(props.window.startDate, props.window.endDate)",
    );
    expect(positionCard()).toContain('t("overview.position.noKeywords")');
    expect(positionCard()).toContain("inverted");
  });

  it("draws the charts from tokens only, with an accessible summary", () => {
    for (const name of ["RhBarChart", "RhLineChart", "RhNoteMarks"]) {
      expect(read(`app/components/rh/${name}.vue`)).not.toMatch(
        /#[0-9a-fA-F]{3,8}\b/,
      );
    }
    for (const name of ["RhBarChart", "RhLineChart"]) {
      const chart = read(`app/components/rh/${name}.vue`);
      expect(chart).toContain(':aria-label="summary"');
      expect(chart).toContain("<title>");
    }
  });

  // Children of role="img" are presentational, so nothing inside the line
  // chart is focusable and the bar chart, whose bars act, is a group.
  it("keeps focusable elements out of an image", () => {
    const line = read("app/components/rh/RhLineChart.vue");

    expect(line).toContain('role="img"');
    expect(line).not.toContain("tabindex");
    expect(read("app/components/rh/RhNoteMarks.vue")).not.toContain("tabindex");
  });

  it("makes the bars one tab stop of links that show the focused day", () => {
    const bars = read("app/components/rh/RhBarChart.vue");

    expect(bars).toContain('role="group"');
    expect(bars).not.toContain('role="img"');
    /* A link unless a page says its bars lead nowhere; links by default. */
    expect(bars).toContain(`:role="selectable ? 'link' : 'img'"`);
    expect(bars).toContain("selectable: true");
    expect(bars).toContain(':tabindex="index === tabStop ? 0 : -1"');
    expect(bars).not.toContain('tabindex="0"');
    expect(bars).toContain(
      "rovingIndex(index, event.key, props.points.length)",
    );
    expect(bars).toContain('v-if="readout"');
    expect(bars).toContain("{{ readout.text }}");
  });

  it("places the bar label by its measured size inside the plot", () => {
    const bars = read("app/components/rh/RhBarChart.vue");

    expect(bars).toContain('ref="readoutLabel"');
    expect(bars).toContain("readoutLabel.value?.getBoundingClientRect()");
    expect(bars).toContain('{ flush: "post" }');
    expect(bars).toContain("placeBarLabel(");
    expect(bars).toContain(
      "{ left, right: left + plotWidth, bottom: plot.top + plot.height }",
    );
    // No guessed half width and no transform that would shift the clamped box.
    expect(bars).not.toContain("READOUT_HALF_WIDTH");
    expect(bars).not.toMatch(/-translate-[xy]-/);
  });
});

describe("section overview building blocks", () => {
  const block = (name: string) => read(`app/components/rh/${name}.vue`);

  it("draws sparkline, meter and stacked bars from tokens only", () => {
    for (const name of [
      "RhSparkline",
      "RhMeter",
      "RhStackedBarChart",
      "RhKpiStrip",
      "RhChartCard",
      "RhChip",
    ]) {
      expect(block(name)).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
    expect(block("RhStackedBarChart")).toContain(':aria-label="summary"');
    expect(block("RhStackedBarChart")).toContain("<title>");
  });

  it("hides sparkline and meter and keeps them out of the tab order", () => {
    for (const name of ["RhSparkline", "RhMeter"]) {
      expect(block(name)).toContain('aria-hidden="true"');
      expect(block(name)).not.toContain("tabindex");
    }
  });

  it("draws no meter fill at zero", () => {
    expect(block("RhMeter")).toContain('v-if="width > 0"');
  });

  it("makes the stacked bars one tab stop of pictures, not links", () => {
    const bars = block("RhStackedBarChart");

    expect(bars).toContain('role="group"');
    expect(bars).toContain('role="img"');
    expect(bars).not.toContain('role="link"');
    expect(bars).not.toContain("@click");
    expect(bars).toContain(':tabindex="index === tabStop ? 0 : -1"');
    expect(bars).not.toContain('tabindex="0"');
    expect(bars).toContain(
      "rovingIndex(index, event.key, props.categories.length)",
    );
    expect(bars).toContain("placeBarLabel(");
    expect(bars).toContain('{ flush: "post" }');
    expect(bars).toContain("{{ readout.text }}");
  });

  it("offers the chart toggle only when there is something to show", () => {
    const card = block("RhChartCard");

    expect(card).toContain('v-if="notice === null"');
    expect(card).toContain('role="region"');
    expect(card).toContain('tabindex="0"');
    expect(card).toContain(":aria-label=");
    // The footer is not part of the chart/table switch.
    expect(card.indexOf('<slot name="footer" />')).toBeGreaterThan(
      card.indexOf('<slot name="table" />'),
    );
  });

  it("leaves the line chart an image on a position axis by default", () => {
    const line = block("RhLineChart");

    expect(line).toContain('axis: "position",');
    expect(line).toContain('role="img"');
    expect(line).not.toContain("tabindex");
  });
});

describe("new note dialog", () => {
  const notesPage = () => read("app/pages/project/[project]/annotations.vue");
  const dialog = () => read("app/components/app/NoteCreateDialog.vue");

  it("opens from the notes page button and from ?new=1", () => {
    expect(notesPage()).toContain('@click="createOpen = true"');
    expect(notesPage()).toContain('if (route.query.new !== "1") return;');
    expect(notesPage()).toContain("<AppNoteCreateDialog");
    expect(notesPage()).toContain('@created="refreshNotes()"');
  });

  it("reports a failed timeline instead of an empty one", () => {
    const source = notesPage();
    expect(source).toContain("sectionState(timelineRequest.status.value");
    /* The state is asked before any empty text, and gives no count. */
    expect(source.indexOf("stateText(timelineState.value, t)")).toBeLessThan(
      source.indexOf('t("notesPage.empty")'),
    );
    expect(source).toContain("readyCount(timelineState.value");
  });

  it("lists the notes on a direct load too, with the session cookie", () => {
    expect(notesPage()).toContain("useSectionResource<NoteTimeline>(");
    expect(read("app/composables/useSectionResource.ts")).toContain(
      'useRequestHeaders(["cookie"])',
    );
  });

  it("posts to the existing endpoint and reports a failure", () => {
    expect(dialog()).toContain('method: "POST"');
    expect(dialog()).toContain("/annotations`");
    expect(dialog()).toContain('error.value = t("detail.notes.saveError")');
    expect(de.detail.notes.saveError).toBe(
      "Notiz konnte nicht gespeichert werden.",
    );
    expect(dialog().indexOf('emit("created")')).toBeGreaterThan(
      dialog().indexOf('method: "POST"'),
    );
  });
});

describe("overview payload", () => {
  // The mapping that carries page titles through moved into the service with
  // the service-layer refactor.
  it("passes discovered page titles through overview top pages", () => {
    expect(read("server/services/performance/overview.ts")).toContain(
      "title: page.title",
    );
  });
});

/* RANKH-147: winners and losers name the day of their SERP rows. */
describe("winners and losers as-of line", () => {
  it("names the SERP rows' days with the shared as-of helpers", () => {
    const source = page();
    expect(source).toContain("serpMoversAsOf(rows)");
    expect(source).toContain("asOfLine(");
    expect(source).toContain('"serp.overview.movers.serpAsOf"');
  });

  it("keeps the subtitle as it was when a list has no SERP row", () => {
    expect(page()).toContain(
      "list.serpAsOf ? `${MOVERS_BASIS} · ${list.serpAsOf}` : MOVERS_BASIS",
    );
  });
});
