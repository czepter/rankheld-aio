import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(resolve(import.meta.dirname, path), "utf8");

const page = read("project/[project]/annotations.vue");

describe("project notes page", () => {
  it("offers adding a note with the shared dialog", () => {
    expect(page).toMatch(
      /<RhButton @click="createOpen = true">[\s\S]*?t\("notesPage\.add"\)[\s\S]*?<\/RhButton>/,
    );
    expect(page).toContain("<AppNoteCreateDialog");
    expect(page).toContain('@created="refreshNotes()"');
  });

  it("opens that dialog for ?new=1, once", () => {
    expect(page).toContain('if (route.query.new !== "1") return;');
    expect(page).toContain("createOpen.value = true;");
    expect(page).toContain(
      "router.replace({ query: { ...route.query, new: undefined } })",
    );
  });

  it("reads the timeline, the chart marks and the clicks", () => {
    expect(page).toContain('"annotations/timeline"');
    expect(page).toMatch(/projectId,\s*"annotations",/);
    expect(page).toMatch(/projectId,\s*"overview",/);
    /* It sends the cookie and keeps failed apart from empty. */
    expect(page.match(/useSectionResource</g)).toHaveLength(3);
    /* Four feeds, and it hides errors. */
    expect(page).not.toContain("useProjectData(");
  });

  it("refreshes list and marks after a note was added or changed", () => {
    expect(page).toContain(
      "Promise.all([timelineRequest.refresh(), notesRequest.refresh()])",
    );
    expect(page).toContain("await refreshNotes();");
  });

  it("derives loading and failed states from the request status", () => {
    for (const request of [
      "timelineRequest",
      "notesRequest",
      "overviewRequest",
    ]) {
      expect(page).toContain(`sectionState(${request}.status.value`);
    }
    expect(page).toContain("stateText(timelineState.value, t)");
    expect(page).toContain(
      `:role="timelineState === 'failed' ? 'alert' : undefined"`,
    );
    expect(page).toContain(':state="overviewState"');
    expect(page).toContain("marksState === 'failed'");
  });

  it("closes the drawer before the edit dialog opens", () => {
    expect(page).toContain('@close-auto-focus="onDrawerClosed"');
    expect(page).toContain("<SheetTitle");
    expect(page).toContain("<AppAnnotationDetailModal");
    expect(page).toContain(':error-text="saveError"');
    expect(page).toContain(':pending="savePending"');
  });

  it("names the stored note type on the rows and in the drawer", () => {
    expect(page).toContain("noteKindLabel(row.note.kind, t)");
    expect(page).toContain("noteKindLabel(drawerNote.kind, t)");
  });

  it("shows property clicks in the list column and in the drawer", () => {
    expect(page).toContain("after: clicksAfter(note.clicksWindow, t),");
    expect(page).toContain('{{ t("notesPage.clicksAfter") }}');
    expect(page).not.toContain("CLICKS_EXPLANATION");
    expect(page).toContain("clicksCards(drawerNote.clicksWindow, t)");
    /* The position stays, in the drawer. */
    expect(page).toContain("{{ positionAfter(drawerNote, t).value }}");
  });

  it("filters the list, not the chart, by type", () => {
    expect(page).toContain(`:label="t('notesPage.type')"`);
    expect(page).toMatch(
      /searchNotes\(\s*filterNotesByKind\(loadedNotes\.value, kind\.value\),\s*search\.value,\s*t,/,
    );
    expect(page).toContain("if (!answer || kind.value === ALL_NOTE_KINDS)");
    expect(page).not.toContain("Typ-Filter gelten nur für diese.");
    expect(page).toContain("noteMarks(notesRequest.data.value!.annotations");
  });

  it("draws the days around the note in the drawer, with its mark", () => {
    expect(page).toContain('<figure v-if="drawerChart"');
    expect(page).toContain(':marks="drawerMarks"');
    expect(page).toContain("unnumbered: number === undefined,");
    expect(page).not.toContain("CLICKS_CHART_CAPTION");
  });

  it("adds annotation navigation to the project sidebar", () => {
    const sidebar = read("../composables/useAppNav.ts");

    expect(sidebar).toContain("/annotations");
    expect(sidebar).toContain("nav.groups.annotations");
  });
});
