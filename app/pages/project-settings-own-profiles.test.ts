import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { germanT } from "../test/locale-t";

const page = readFileSync(
  fileURLToPath(
    new URL("./project/[project]/settings/serp-tracking.vue", import.meta.url),
  ),
  "utf8",
);

describe("project settings: own profiles", () => {
  it("loads the saved profiles and PUTs the full list on add and remove", () => {
    expect(page).toContain("/own-profiles");
    expect(page).toContain('method: "PUT"');
    expect(page).toContain("putProfiles([...before, input])");
    expect(page).toContain(
      "putProfiles(profileUrls.value.filter((u) => u !== url))",
    );
  });

  it("shows what the server saved and an inline error when it dropped the entry", () => {
    expect(page).toContain("ownProfiles.saved");
    expect(page).toContain("ownProfiles.invalid");
    expect(page).toContain("ownProfiles.duplicate");
    expect(page).toContain('role="alert"');
  });

  it("keeps the data hooks of the list", () => {
    expect(page).toContain("data-own-profiles");
    expect(page).toContain("data-profile-stat");
  });

  it("has a remove button per profile and a stat line", () => {
    expect(page).toContain("ownProfiles.removeLabel");
    expect(page).toContain("ownProfiles.stat");
    expect(page).toContain("ownProfiles.statNone");
  });

  it("offers each suggestion as a status line with one add button, no dismiss", () => {
    expect(page).toContain("data-profile-suggestion");
    expect(page).toContain("<AppSerpStatusLine");
    expect(page).toContain("adoptSuggestion(suggestion.url)");
    expect(page).toContain("putProfiles([...profileUrls.value, url])");
    expect(page).toContain("reloadOwnProfiles");
    expect(page).not.toMatch(/dismiss|ignore|ausblenden/i);
  });

  it("words the suggestion and stat lines like the design", () => {
    expect(germanT("ownProfiles.found")).toBe("Gefunden:");
    expect(germanT("ownProfiles.inSerps", { count: 3 }, 3)).toBe("in 3 SERPs");
    expect(germanT("ownProfiles.inSerps", { count: 1 }, 1)).toBe("in 1 SERP");
    expect(germanT("ownProfiles.titleContains", { text: "50mm freunde" })).toBe(
      "Titel enthält „50mm freunde“.",
    );
    expect(
      germanT("ownProfiles.addressContains", { text: "50mmfreunde" }),
    ).toBe("Adresse enthält „50mmfreunde“.");
    expect(germanT("ownProfiles.adopt")).toBe("Übernehmen");
    expect(germanT("ownProfiles.statNone")).toBe("in keiner SERP");
    expect(germanT("ownProfiles.stat", { count: 3, rank: 2 }, 3)).toBe(
      "in 3 SERPs · bester Platz 2",
    );
  });

  it("reads like the design", () => {
    expect(germanT("ownProfiles.title")).toBe("Eigene Profile");
    expect(germanT("ownProfiles.description")).toBe(
      "Treffer auf diesen Adressen zählen in jeder SERP als „du“, auch außerhalb deiner Domain.",
    );
    expect(germanT("ownProfiles.invalid")).toBe("Das ist keine Profiladresse.");
  });
});

describe("project settings: business name for a reader", () => {
  it("says that loading failed instead of 'not set'", () => {
    expect(page).toContain("error: businessNameError");
    expect(page).toMatch(
      /businessNameError\s*\?\s*t\("serpBlocks\.businessName\.loadFailed"\)\s*:\s*businessNameInput \|\| t\("access\.notSet"\)/,
    );
    expect(germanT("serpBlocks.businessName.loadFailed")).toBe(
      "Konnte nicht geladen werden.",
    );
  });
});
