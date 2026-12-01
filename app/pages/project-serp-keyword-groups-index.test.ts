import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL(
      "./project/[project]/serp-tracking/keywords/groups/index.vue",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("tracked keyword groups index page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches the groups list", () => {
    expect(source).toContain("/tracked-keyword-groups");
  });

  it("forwards SSR cookies so a direct/refresh load doesn't 401 into an empty list", () => {
    expect(source).toContain('useRequestHeaders(["cookie"])');
  });

  it("renders a sortable aggregate table, not a card grid", () => {
    /* The list card draws the shared sortable table. */
    expect(source).toContain("<RhListTable");
    expect(
      readFileSync(
        fileURLToPath(
          new URL("../components/rh/RhListTable.vue", import.meta.url),
        ),
        "utf8",
      ),
    ).toContain("<AppPrototypeDataTable");
    expect(source).not.toContain("sm:grid-cols-2");
  });

  it("shows the trend and coverage the DTO already carried", () => {
    expect(source).toContain("AppRankDeltaCell");
    expect(source).toContain("rankedCount");
  });

  it("summarises each group's rules so rule-driven groups are distinguishable", () => {
    expect(source).toContain("rules: ruleSummary(g.rules)");
  });

  /* Nested rules are stored as one JSON string, which must not be printed. The
     sentence itself is covered in keyword-group-rule-display.test.ts. */
  it("prints the rules with the keyword groups' rule summary", () => {
    expect(source).toMatch(
      /formatKeywordGroupRuleText\(t, serpGroupRuleTree\(rules\), \[\]\)/,
    );
    expect(source).not.toMatch(/rules\[0\]!?\.term/);
  });

  it("offers edit and delete per row", () => {
    expect(source).toContain("onDelete");
    expect(source).toContain("DELETE");
  });

  it("confirms before deleting a group", () => {
    expect(source).toContain("confirm(");
    expect(source).toMatch(/if \(!confirm\(.*\)\)\s*return;/);
  });

  it("stops the delete click from also navigating the row", () => {
    expect(source).toMatch(/@click\.stop="onDelete\(/);
  });

  it("opens TrackedKeywordGroupForm to create a group", () => {
    expect(source).toContain("TrackedKeywordGroupForm");
  });

  it("links each row to the group detail route", () => {
    expect(source).toContain("keywords/groups/");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
    expect(source).not.toContain(
      "Noch keine Gruppen. Erstelle oben eine neue Gruppe.",
    );
  });

  it("shows an empty state instead of a bare paragraph", () => {
    expect(source).toContain("AppEmptyState");
  });

  it("shows the empty state only for a loaded, empty list", () => {
    expect(source).toContain(
      "v-if=\"listState === 'ready' && data.groups.length === 0\"",
    );
  });

  it("keeps Enter on the delete button away from the row link", () => {
    expect(source).toContain("@keydown.enter.stop");
  });

  it("gives the label-less actions column an accessible sort-button name", () => {
    // label is deliberately "" (a header reading "Aktion" over a delete
    // button reads oddly), but PrototypeDataTable's sort button then has no
    // accessible name at all unless ariaLabel is set — same fix Task 7 made
    // for the keywords page's select column.
    expect(source).toContain(
      'ariaLabel: t("serp.groups.actionsColumnAriaLabel")',
    );
  });
});
