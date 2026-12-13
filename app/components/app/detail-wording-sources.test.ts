/* Source checks: text on the shared dialogs and rebuilt screens comes from the
   locale files, and the sitemap pages claim no submission date. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const template = (path: string) => {
  const source = readFileSync(path, "utf8");
  return source
    .slice(source.indexOf("<template>"))
    .replace(/<!--[\s\S]*?-->/g, "");
};

describe("dialogs and reused components", () => {
  it.each([
    "app/components/app/NoteCreateDialog.vue",
    "app/components/app/AnnotationDetailModal.vue",
    "app/components/app/AnnotationLinkEditor.vue",
    "app/components/app/SerpLocationPicker.vue",
    "app/components/app/PrototypeDateRangeFilter.vue",
    "app/components/app/KeywordGroupForm.vue",
    "app/components/app/TrackedKeywordGroupForm.vue",
    "app/components/app/PageGroupForm.vue",
    "app/components/app/KeywordGroupRuleBuilderNode.vue",
    "app/components/ui/dialog/DialogContent.vue",
    "app/components/ui/sheet/SheetContent.vue",
    "app/components/ui/calendar/Calendar.vue",
    "app/components/rh/RhNoteMarks.vue",
  ])("%s holds no text of its own", (path) => {
    const markup = template(path);

    expect(markup).not.toMatch(
      /[äöüÄÖÜß]|\b(?:Abbrechen|Speichern|Notiz|Datum|Pages?|Close|Regel|Land|Sprache|Von|Bis)\b(?![^{]*\}\})(?=\s*<)/,
    );
    expect(markup).not.toMatch(
      /(?<![:\w-])(?:aria-label|placeholder|label)="[A-Za-z]/,
    );
  });

  it("names the close buttons in the app's language", () => {
    for (const path of [
      "app/components/ui/dialog/DialogContent.vue",
      "app/components/ui/sheet/SheetContent.vue",
    ]) {
      expect(template(path)).toContain(
        'closeLabel ?? $t("detail.common.close")',
      );
    }
  });

  it("gives the calendar the app's locale", () => {
    expect(template("app/components/ui/calendar/Calendar.vue")).toContain(
      ':locale="props.locale ?? appLocale"',
    );
  });

  it("shows a note's date as a day, not as an ISO string", () => {
    expect(template("app/components/app/AnnotationDetailModal.vue")).toContain(
      "formatIsoDay(selectedAnnotation.date, locale)",
    );
  });
});

describe("sitemap pages", () => {
  it.each([
    "app/pages/project/[project]/onpage/sitemaps/index.vue",
    "app/pages/project/[project]/onpage/sitemaps/[sitemapCuid].vue",
  ])("%s shows no submission date, for none exists", (path) => {
    expect(readFileSync(path, "utf8")).not.toMatch(/submitted|Eingereicht/i);
  });
});
