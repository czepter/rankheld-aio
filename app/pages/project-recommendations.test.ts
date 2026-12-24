import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const page = () => read("app/pages/project/[project]/recommendations.vue");
const card = () => read("app/components/app/RecommendationCard.vue");
const row = () => read("app/components/app/RecommendationRuleRow.vue");
const done = () => read("app/components/app/RecommendationDoneRow.vue");
const everything = () => [page(), card(), row(), done()].join("\n");

describe("Maßnahmen-Seite", () => {
  it("reads only the recommendations route", () => {
    const source = page();

    expect(source).toContain("/recommendations`");
    expect(source).not.toContain("useProjectData");
  });

  it("has the four sections in order", () => {
    const source = page();
    const order = ["rec-fix", "rec-cards", "rec-done", "rec-tidy"].map((id) =>
      source.indexOf(`id="${id}"`),
    );

    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const key of ["fix", "cards", "done", "tidy"]) {
      expect(source).toContain(`recommendations.sections.${key}.title`);
    }
  });

  it("links the full list of queries at position 5-20", () => {
    expect(page()).toContain("/search-console/opportunities");
    expect(page()).toContain("recommendations.sections.cards.allQueries");
  });

  it("opens the first card only and keeps the tidy rows collapsed", () => {
    const source = page();

    expect(source).toContain("toggled.value[id] ?? index === 0");
    expect(source).toContain("const tidyOpen = ref(false)");
    expect(source).toContain(':aria-expanded="tidyOpen"');
  });

  it("covers loading, failure, first run and a missing Search Console", () => {
    const source = page();

    expect(source).toContain("recommendations.loading");
    expect(source).toContain("recommendations.failed");
    expect(source).toContain("response.computedAt === null");
    expect(source).toContain("recommendations.firstRun.title");
    expect(source).toContain("!response.hasSearchConsole");
    expect(source).toContain("recommendations.noSearchConsole.title");
    expect(source).toContain("recommendations.empty");
  });

  it("renders the card header as a button with aria-expanded", () => {
    const source = card();
    const button = source.slice(
      source.indexOf("<button"),
      source.indexOf("</button>"),
    );

    expect(button).toContain('type="button"');
    expect(button).toContain(':aria-expanded="open"');
    expect(button).toContain(':aria-controls="bodyId"');
    expect(button).toContain("emit('toggle')");
  });

  it("offers to start an audit where no run exists", () => {
    const source = card();
    const none = source.slice(
      source.indexOf("signals.audit.status === 'none'"),
    );
    const paragraph = none.slice(0, none.indexOf("</p>"));

    expect(paragraph).toContain("/onpage/audit`");
    expect(paragraph).toContain("recommendations.audit.start");
  });

  it("shows the four sources and the track step with the dialog prefilled", () => {
    const source = card();

    for (const key of ["gsc", "serp", "audit", "cwv"]) {
      expect(source).toContain(`recommendations.columns.${key}.title`);
    }
    expect(source).toContain("AppTrackKeywordDialog");
    expect(source).toContain(':initial-keywords="[signals.serp.keyword]"');
    expect(source).toContain("recommendations.step.trackNow");
  });

  it("has no Übernehmen, Später or manual done anywhere", () => {
    const source = everything();

    expect(source).not.toMatch(/Übernehmen|Später|Later|Accept/);
    expect(source).not.toMatch(/mark(As)?Done|markDone|dismiss/i);
    // Check circles are decoration, never a control.
    expect(card()).not.toMatch(/<input[^>]*checkbox/);
  });

  it("links each rule to its path inside the project", () => {
    const source = row();

    expect(source).toContain("`/project/${props.projectId}${props.rule.path}`");
    expect(source).toContain("RhButton");
  });

  it("stacks the source columns on small screens", () => {
    expect(card()).toContain("md:grid-cols-[1.7fr_1fr_1fr_.8fr]");
  });

  it("says unknown, not not-found, for a list that ended early", () => {
    expect(card()).toMatch(
      /signals\.serp\.rankUnknown\s*\?\s*unknownRankText\(t, signals\.serp\.checkedDepth/,
    );
  });

  it("prints no keyboard hints", () => {
    expect(everything()).not.toMatch(/Esc|Strg|Cmd/);
  });
});
