import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  groupSaveErrorMessage,
  saveAsGroupDraft,
  SAVE_GROUP_NO_TERM,
  SAVE_GROUP_TERM_TOO_LONG,
} from "./save-as-group";
import { germanT } from "../test/locale-t";

const read = (path: string) =>
  readFileSync(resolve(import.meta.dirname, path), "utf8");

describe("saving the text filter as a group", () => {
  it("needs a term", () => {
    for (const search of ["", "   ", "\t \n"]) {
      expect(saveAsGroupDraft(search)).toEqual({
        prefill: null,
        reason: SAVE_GROUP_NO_TERM,
      });
    }
  });

  it("takes the trimmed term as name and rule", () => {
    expect(saveAsGroupDraft("  Hochzeit Jena ")).toEqual({
      prefill: { name: "Hochzeit Jena", term: "Hochzeit Jena" },
      reason: null,
    });
  });

  it("stops above the 200 characters a rule may have", () => {
    expect(saveAsGroupDraft("a".repeat(200)).reason).toBeNull();
    expect(saveAsGroupDraft("a".repeat(201))).toEqual({
      prefill: null,
      reason: SAVE_GROUP_TERM_TOO_LONG,
    });
  });

  it("names a taken group name and keeps other errors general", () => {
    expect(
      groupSaveErrorMessage({
        data: { statusMessage: "Gruppenname bereits vergeben" },
      }),
    ).toBe("detail.group.duplicateName");
    for (const error of [new Error("offline"), { data: {} }, null]) {
      expect(groupSaveErrorMessage(error)).toBe("detail.group.saveError");
    }
  });
});

describe("the group form's prefill", () => {
  const form = read("../components/app/KeywordGroupForm.vue");

  it("is optional and fills the name and one contains rule", () => {
    expect(form).toContain("prefill?: KeywordGroupPrefill;");
    expect(form).toContain("prefill.name.trim().slice(0, GROUP_NAME_MAX)");
    expect(form).toContain("buildPrefillDraft(prefill.term)");
    /* An existing group wins, and a prefill alone is not an edit. */
    expect(form).toContain("const prefill = initial ? null : props.prefill;");
    expect(form).toContain(
      "const isEditing = computed(() => Boolean(props.initial));",
    );
  });
});

describe("the button on the query list", () => {
  const page = read("../pages/project/[project]/search-console/queries.vue");

  it("is disabled with a visible reason", () => {
    expect(page).toContain(':disabled="saveGroupDraft.prefill === null"');
    expect(page).toContain('id="save-group-reason"');
    expect(page).toContain("{{ $t(saveGroupDraft.reason) }}");
  });

  it("returns the focus to the button when the dialog closes", () => {
    expect(page).toContain('@close-auto-focus="onSaveGroupClosed"');
    expect(page).toContain("saveGroupOpener?.focus();");
  });

  it("creates through the existing endpoint and opens the group", () => {
    expect(page).toContain(
      "`/api/projects/${encodeURIComponent(projectId)}/groups?${filterQueryString.value}`",
    );
    expect(page).toContain(
      "projectKeywordGroupPath(projectId, response.group)",
    );
    expect(page).toContain("groupSaveErrorMessage(error)");
    expect(page).toContain(':submitting="saveGroupPending"');
  });

  it("says what the group does not keep", () => {
    expect(page).toContain('$t("searchConsole.queries.notSaved")');
    expect(germanT("searchConsole.queries.notSaved")).toBe(
      "Land und Zeitraum werden nicht in der Gruppe gespeichert.",
    );
    /* The reasons are keys that exist. */
    expect(germanT(SAVE_GROUP_NO_TERM)).toBe("Erst nach einem Begriff filtern");
    expect(germanT(SAVE_GROUP_TERM_TOO_LONG)).toBe("Begriff ist zu lang");
  });
});
