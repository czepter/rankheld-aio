import { describe, expect, it } from "vitest";

import {
  GSC_FILTER_REASON_BRAND_NAME_MISSING,
  GSC_FILTER_REASON_PAGES_HAVE_NO_QUERY,
  resolveFilterSupport,
  type GscFilterView,
} from "../gsc-filter-support";

const withTerms = {
  brand: "branded",
  country: "deu",
  hasBrandTerms: true,
} as const;

/** One test per cell of the matrix "What can be combined" (RANKH-62). */
describe("resolveFilterSupport", () => {
  describe("country", () => {
    const views: GscFilterView[] = [
      "queries",
      "pages",
      "charts",
      "striking_distance",
      "changes_queries",
      "changes_pages",
    ];
    for (const view of views) {
      it(`is stored on ${view}`, () => {
        const support = resolveFilterSupport(withTerms, view);
        expect(support.country).toEqual({
          enabled: true,
          source: "stored",
          reasonKey: null,
        });
      });
    }
  });

  describe("brand", () => {
    it("queries list: stored", () => {
      const support = resolveFilterSupport(withTerms, "queries");
      expect(support.brand).toMatchObject({ enabled: true, source: "stored" });
      expect(support.effectiveBrand).toBe("branded");
    });

    it("pages list: disabled with its reason", () => {
      const support = resolveFilterSupport(withTerms, "pages");
      expect(support.brand).toEqual({
        enabled: false,
        source: null,
        reasonKey: GSC_FILTER_REASON_PAGES_HAVE_NO_QUERY,
      });
      expect(support.brandValues.branded.enabled).toBe(false);
      expect(support.effectiveBrand).toBe("all");
    });

    it("charts: rollup", () => {
      const support = resolveFilterSupport(withTerms, "charts");
      expect(support.brand).toMatchObject({ enabled: true, source: "rollup" });
      expect(support.brandValues.non_branded.source).toBe("rollup");
    });

    it("striking distance: stored", () => {
      const support = resolveFilterSupport(withTerms, "striking_distance");
      expect(support.brand).toMatchObject({ enabled: true, source: "stored" });
    });

    it("changes on queries: stored", () => {
      const support = resolveFilterSupport(withTerms, "changes_queries");
      expect(support.brand).toMatchObject({ enabled: true, source: "stored" });
    });

    it("changes on pages: disabled, pages have no query", () => {
      const support = resolveFilterSupport(withTerms, "changes_pages");
      expect(support.brand.enabled).toBe(false);
      expect(support.brand.reasonKey).toBe(
        GSC_FILTER_REASON_PAGES_HAVE_NO_QUERY,
      );
      expect(support.effectiveBrand).toBe("all");
    });
  });

  describe("without a brand term", () => {
    it("disables both brand values with 'Markenname fehlt'", () => {
      const support = resolveFilterSupport(
        { brand: "non_branded", country: "all", hasBrandTerms: false },
        "queries",
      );
      expect(support.brandValues.branded).toEqual({
        enabled: false,
        source: null,
        reasonKey: GSC_FILTER_REASON_BRAND_NAME_MISSING,
      });
      expect(support.brandValues.non_branded.enabled).toBe(false);
      expect(support.effectiveBrand).toBe("all");
    });

    it("keeps 'all' working", () => {
      const support = resolveFilterSupport(
        { brand: "all", country: "all", hasBrandTerms: false },
        "charts",
      );
      expect(support.effectiveBrand).toBe("all");
      expect(support.country.enabled).toBe(true);
    });

    it("on pages the page reason wins over the missing name", () => {
      const support = resolveFilterSupport(
        { brand: "all", country: "all", hasBrandTerms: false },
        "pages",
      );
      expect(support.brandValues.branded.reasonKey).toBe(
        GSC_FILTER_REASON_PAGES_HAVE_NO_QUERY,
      );
    });
  });
});
