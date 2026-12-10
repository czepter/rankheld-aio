/**
 * What the audit read of a page's JSON-LD: the types it found and, per rich
 * result feature, how many items it judged and which requirements failed.
 * Messages are stable codes such as `missing:offers.priceCurrency`; the
 * client turns them into text.
 */

export const STRUCTURED_DATA_FEATURES = [
  "breadcrumb",
  "product-snippet",
  "merchant-listing",
] as const;
export type StructuredDataFeatureId = (typeof STRUCTURED_DATA_FEATURES)[number];

export type StructuredDataFeature = {
  feature: StructuredDataFeatureId;
  /** Items of this feature on the page. */
  items: number;
  /** Distinct codes, at most `STRUCTURED_DATA_CAP`. */
  errors: string[];
  warnings: string[];
};

export type StructuredDataSummary = {
  /** `application/ld+json` scripts on the page. */
  blocks: number;
  /** Of those, the ones that are not valid JSON. */
  parseErrors: number;
  types: string[];
  features: StructuredDataFeature[];
};

export const STRUCTURED_DATA_CAP = 20;

/** What an event or a check group is about: the JSON itself or one feature. */
export type StructuredDataGroup = "invalid-json" | StructuredDataFeatureId;

/** The audit checks that judge a group, errors first. */
export const STRUCTURED_DATA_CHECK_IDS: Record<
  StructuredDataGroup,
  { errors: string; warnings: string | null }
> = {
  "invalid-json": { errors: "structured-data-invalid-json", warnings: null },
  breadcrumb: {
    errors: "structured-data-breadcrumb-errors",
    warnings: "structured-data-breadcrumb-warnings",
  },
  "product-snippet": {
    errors: "structured-data-product-snippet-errors",
    warnings: "structured-data-product-snippet-warnings",
  },
  "merchant-listing": {
    errors: "structured-data-merchant-listing-errors",
    warnings: "structured-data-merchant-listing-warnings",
  },
};
