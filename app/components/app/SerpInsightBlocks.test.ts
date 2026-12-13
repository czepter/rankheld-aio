import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { germanT } from "../../test/locale-t";

const read = (name: string) =>
  readFileSync(resolve(import.meta.dirname, name), "utf8");

describe("AI overview block", () => {
  const source = read("SerpAiOverviewBlock.vue");

  it("names the cited sources, whether the project is one, and the days", () => {
    expect(source).toContain("aiOverview.cites");
    expect(source).toContain("aiOverview.ownYes");
    expect(source).toContain("aiOverview.ownNot");
    expect(source).toContain("aiOverview.days");
    expect(source).toContain("aiOverview.competitorSource");
    expect(source).toContain("border-dashed");
  });

  it("reads like the design", () => {
    expect(
      germanT("serp.detail.snapshot.aiOverview.cites", { count: 5 }, 5),
    ).toBe("zitiert 5 Quellen");
    expect(
      germanT("serp.detail.snapshot.aiOverview.days", { on: 21, total: 30 }),
    ).toBe("an 21 von 30 Tagen");
    expect(
      germanT("serp.detail.snapshot.aiOverview.competitorSource", {
        domain: "a.de",
      }),
    ).toBe("a.de · Wettbewerber");
  });
});

describe("ads block", () => {
  const source = read("SerpAdsBlock.vue");

  it("lists count, placement, domains and tracked competitors, with a fallback", () => {
    expect(source).toContain("summary.hasDetails");
    expect(source).toContain("summary.domains.join");
    expect(source).toContain("ads.noDetails");
    expect(source).toContain("summary.competitors > 0");
    expect(source).toContain("border-dashed");
  });

  it("reads like the design", () => {
    expect(germanT("serp.detail.snapshot.ads.top", { count: 3 })).toBe(
      "3 oben",
    );
    expect(germanT("serp.detail.snapshot.ads.bottom", { count: 2 })).toBe(
      "2 unten",
    );
    expect(germanT("serp.detail.snapshot.ads.noDetails")).toBe(
      "Details für diesen Tag nicht gespeichert",
    );
  });
});

describe("snapshot header lines", () => {
  it("reads like the design", () => {
    expect(
      germanT("serp.detail.snapshot.spellCorrection", {
        corrected: "hochzeitsfotograf",
        keyword: "hochzeitsfotograph",
      }),
    ).toBe(
      "Die Suchmaschine hat korrigiert und zeigt Ergebnisse für „hochzeitsfotograf“ statt „hochzeitsfotograph“.",
    );
    expect(germanT("serp.detail.snapshot.restoredFromWeb")).toBe(
      "Ersatzergebnis: Die erste Antwort war unbrauchbar. Diese SERP stammt aus einer zweiten Abfrage.",
    );
    expect(germanT("serp.detail.snapshot.totalHits", { count: "68" })).toBe(
      "68 Treffer gesamt",
    );
    expect(
      germanT("serp.detail.snapshot.ownHits", {
        count: 2,
        labels: "Website, Instagram",
      }),
    ).toBe("du × 2 · Website, Instagram");
    expect(
      germanT("serp.detail.snapshot.profileTag", { label: "Instagram" }),
    ).toBe("Du · Instagram");
    expect(germanT("serp.detail.snapshot.pagePlace", { rank: 10 })).toBe(
      "Stelle 10",
    );
  });

  it("answers the question summary of the in-list block", () => {
    expect(
      germanT("serp.detail.snapshot.featureBlock.questions", { count: 4 }, 4),
    ).toBe("4 Fragen");
  });
});

describe("rail: questions and related searches", () => {
  const questions = read("KeywordDetailQuestions.vue");
  const related = read("KeywordDetailRelatedSearches.vue");

  it("lists each question with its source and a 'du' chip, without answered chips", () => {
    expect(questions).toContain("serpQuestions");
    expect(questions).toContain("item.question");
    expect(questions).toContain("item.source");
    expect(questions).toContain("serp.detail.questions.you");
    expect(questions).not.toMatch(/beantwortet|fehlt/);
    expect(questions).toContain('v-if="questions.length > 0"');
  });

  it("links a tracked related search with its position and offers to track the others", () => {
    expect(related).toContain("relatedSearches(");
    expect(related).toContain("pathFor(row.tracked.id)");
    expect(related).toContain("shortPosition");
    expect(related).toContain("relatedSearches.unranked");
    expect(related).toContain("relatedSearches.track");
  });

  it("creates the keyword with this keyword's device, location and language", () => {
    /* The write is the paid step every keyword form uses. */
    expect(related).toContain("useAddKeywordsPaid(");
    expect(related).toContain("device: props.detail.device");
    expect(related).toContain("locationCode: props.detail.locationCode");
    expect(related).toContain("languageCode: props.detail.languageCode");
    /* The server resolves the frequency: the body names none. */
    expect(related).not.toContain("fetchFrequency:");
    expect(related).toContain('emit("tracked")');
    expect(related).toContain("<AppAddKeywordsConfirm");
  });

  it("is wired into the detail page", () => {
    const view = read("KeywordDetailView.vue");
    expect(view).toContain("<AppKeywordDetailQuestions");
    expect(view).toContain("<AppKeywordDetailRelatedSearches");
    expect(view).toContain('@tracked="trackedList.refresh()"');
    expect(view).toContain(':ai-overview-days="detail.aiOverview"');
    expect(view).toContain("/own-profiles");
  });
});

describe("SERP features rail", () => {
  const features = read("KeywordDetailFeatures.vue");
  const badge = read("SerpFeatureBadge.vue");

  it("uses the ads-aware presence and names absent AI overview and ads", () => {
    expect(features).toContain("snapshot?.adsPresent");
    expect(features).toContain("namedAbsentFeatures");
    expect(badge).toContain("serp.detail.noFeature");
    expect(germanT("serp.detail.noFeature.ai_overview")).toBe(
      "keine KI-Übersicht",
    );
    expect(germanT("serp.detail.noFeature.paid")).toBe("keine Anzeigen");
  });
});
