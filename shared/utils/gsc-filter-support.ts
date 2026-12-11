/**
 * Which Search Console filter works on which view (RANKH-62, matrix "What can
 * be combined"). One pure function, so the server and every control read the
 * same answer. A disabled control shows `reasonKey` as tooltip and as text for
 * screen readers.
 */

export type GscBrandFilter = "all" | "branded" | "non_branded";

export const GSC_BRAND_FILTERS: readonly GscBrandFilter[] = [
  "all",
  "branded",
  "non_branded",
];

export type GscFilterView =
  | "queries"
  | "pages"
  | "charts"
  | "striking_distance"
  | "changes_queries"
  | "changes_pages";

/** How a view gets its numbers for a filter: from the stored level or the brand rollup. */
export type GscFilterSource = "stored" | "rollup";

export type GscFilterSupportEntry = {
  enabled: boolean;
  source: GscFilterSource | null;
  /** i18n key of the reason when `enabled` is false. */
  reasonKey: string | null;
};

export const GSC_FILTER_REASON_PAGES_HAVE_NO_QUERY =
  "gscFilters.pagesHaveNoQuery";
export const GSC_FILTER_REASON_BRAND_NAME_MISSING =
  "gscFilters.brandNameMissing";

export type GscFilterSupportInput = {
  brand: GscBrandFilter;
  country: string;
  /** Whether the project has at least one brand term or `brand` rule. */
  hasBrandTerms: boolean;
};

export type GscFilterSupport = {
  country: GscFilterSupportEntry;
  /** The brand control as a whole on this view. */
  brand: GscFilterSupportEntry;
  /** The two brand values, which are also off while no brand term exists. */
  brandValues: {
    branded: GscFilterSupportEntry;
    non_branded: GscFilterSupportEntry;
  };
  /** The brand value the view actually applies. */
  effectiveBrand: GscBrandFilter;
};

const disabled = (reasonKey: string): GscFilterSupportEntry => ({
  enabled: false,
  source: null,
  reasonKey,
});

export function resolveFilterSupport(
  filters: GscFilterSupportInput,
  view: GscFilterView,
): GscFilterSupport {
  const country: GscFilterSupportEntry = {
    enabled: true,
    source: "stored",
    reasonKey: null,
  };

  const brandOnView: GscFilterSupportEntry =
    view === "pages" || view === "changes_pages"
      ? disabled(GSC_FILTER_REASON_PAGES_HAVE_NO_QUERY)
      : {
          enabled: true,
          source: view === "charts" ? "rollup" : "stored",
          reasonKey: null,
        };

  const brandValue = (): GscFilterSupportEntry =>
    !brandOnView.enabled
      ? brandOnView
      : filters.hasBrandTerms
        ? brandOnView
        : disabled(GSC_FILTER_REASON_BRAND_NAME_MISSING);

  const brandValues = { branded: brandValue(), non_branded: brandValue() };

  const effectiveBrand: GscBrandFilter =
    filters.brand !== "all" && brandValues[filters.brand].enabled
      ? filters.brand
      : "all";

  return { country, brand: brandOnView, brandValues, effectiveBrand };
}
