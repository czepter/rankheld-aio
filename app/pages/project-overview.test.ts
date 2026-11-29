import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const page = () => read("app/pages/project/[project]/index.vue");

describe("property overview layout", () => {
  it("reads from the top: header, source cards, charts, movers, notes", () => {
    const template = page().slice(page().indexOf("<template>"));
    const order = [
      "<RhPageHeader",
      'title="Search Console"',
      'title="SERP Tracking"',
      'title="OnPage"',
      "moverLists",
      'title="Letzte Notizen"',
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

  it("draws no value that has no data behind it", () => {
    const source = page();

    for (const gone of [
      "Sichtbarkeit",
      "Wirkung",
      "Alle Bewegungen",
      "<RhChip",
      "Quota",
    ]) {
      expect(source).not.toContain(gone);
    }
  });

  it("states what the movers compare instead of claiming 7 days for all", () => {
    expect(page()).toContain(
      "Search Console: 7 Tage gegenüber den 7 davor · SERP: seit letzter Messung · OnPage: letzte zwei Messungen",
    );
    expect(page()).not.toContain("alle Quellen");
    expect(page()).toContain("Keine nennenswerten Bewegungen.");
  });

  it("binds each KPI's change and tone, so a rising error count reads red", () => {
    expect(page().match(/:tone="kpi\.tone"/g)).toHaveLength(3);
    expect(page().match(/:change="kpi\.change"/g)).toHaveLength(3);
  });

  it("takes the fixed windows from one helper", () => {
    expect(page()).toContain("overviewWindows(");
    for (const resource of [
      '"overview"',
      '"onpage-trend"',
      '"movers"',
      '"annotations"',
    ]) {
      expect(page()).toContain(resource);
    }
    expect(page()).toContain("useSerpTrend(projectId, () => windows.serp)");
  });

  it("offers to connect Search Console instead of printing zeros", () => {
    expect(page()).toContain("!freshness.value.gscConnected");
    expect(page()).toContain("Search Console nicht verbunden.");
    // gsc-select needs a connection id; the sync settings start the flow.
    expect(page()).toContain("`${projectBase}/settings/syncs`");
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
});

describe("new note dialog", () => {
  const notesPage = () => read("app/pages/project/[project]/annotations.vue");
  const dialog = () => read("app/components/app/NoteCreateDialog.vue");

  it("opens from the notes page button and from ?new=1", () => {
    expect(notesPage()).toContain('@click="createOpen = true"');
    expect(notesPage()).toContain('if (route.query.new !== "1") return;');
    expect(notesPage()).toContain("<AppNoteCreateDialog");
    expect(notesPage()).toContain('@created="refreshTimeline()"');
  });

  it("posts to the existing endpoint and reports a failure", () => {
    expect(dialog()).toContain('method: "POST"');
    expect(dialog()).toContain("/annotations`");
    expect(dialog()).toContain("Notiz konnte nicht gespeichert werden.");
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
