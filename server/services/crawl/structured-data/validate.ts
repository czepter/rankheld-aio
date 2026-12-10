// Judges JSON-LD against the requirements Google lists for rich results:
// breadcrumbs, product snippets and merchant listings. Pure: text in, summary
// out. Messages are stable codes, never prose.

import {
  STRUCTURED_DATA_CAP,
  type StructuredDataFeature,
  type StructuredDataFeatureId,
  type StructuredDataSummary,
} from "~~/shared/types/structured-data";

import { isObject, readJsonLd, typesOf, type JsonLdNode } from "./extract";

type Messages = { errors: Set<string>; warnings: Set<string> };

const values = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value];

const objects = (value: unknown): JsonLdNode[] =>
  values(value).filter(isObject);

/** A string with text, a number, or an object that says something. */
function has(value: unknown): boolean {
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.some(has);
  if (isObject(value)) return Object.keys(value).length > 0;
  return false;
}

const str = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** `price` on the offer, or on its `priceSpecification`. */
function nested(offer: JsonLdNode, key: string): unknown {
  if (has(offer[key])) return offer[key];
  return objects(offer.priceSpecification).find((spec) => has(spec[key]))?.[
    key
  ];
}

/* ── Breadcrumb ─────────────────────────────────────────────────────────── */

function breadcrumb(node: JsonLdNode, out: Messages): void {
  const elements = values(node.itemListElement);
  if (!elements.some(has)) {
    out.errors.add("missing:itemListElement");
    return;
  }
  if (elements.length < 2) out.warnings.add("too-few:itemListElement");

  const positions: number[] = [];
  elements.forEach((element, index) => {
    const entry = isObject(element) ? element : {};
    const item = entry.item;
    const itemObject = isObject(item) ? item : null;

    const position = Number(entry.position);
    if (!has(entry.position) || !Number.isFinite(position)) {
      out.errors.add("missing:itemListElement.position");
    } else positions.push(position);

    if (!has(entry.name) && !has(itemObject?.name)) {
      out.errors.add("missing:itemListElement.name");
    }
    const isLast = index === elements.length - 1;
    const hasItem =
      str(item) !== null ||
      (itemObject !== null && (has(itemObject["@id"]) || has(itemObject.url)));
    if (!hasItem && !isLast) out.errors.add("missing:itemListElement.item");
  });
  if (
    positions.length === elements.length &&
    positions.some((position, index) => position !== index + 1)
  ) {
    out.warnings.add("order:itemListElement.position");
  }
}

/* ── Product ────────────────────────────────────────────────────────────── */

const IDENTIFIERS = [
  "gtin",
  "gtin8",
  "gtin12",
  "gtin13",
  "gtin14",
  "mpn",
  "sku",
];

function offersOf(product: JsonLdNode) {
  const all = objects(product.offers);
  const isAggregate = (offer: JsonLdNode) =>
    typesOf(offer).includes("AggregateOffer");
  return {
    offers: all.filter((offer) => !isAggregate(offer)),
    aggregates: all.filter(isAggregate),
  };
}

function snippet(product: JsonLdNode, out: Messages): void {
  if (!has(product.name)) out.errors.add("missing:name");
  const { offers, aggregates } = offersOf(product);
  const hasOffers = has(product.offers);
  if (!has(product.review) && !has(product.aggregateRating) && !hasOffers) {
    out.errors.add("missing:reviewOrAggregateRatingOrOffers");
  }

  for (const offer of offers) {
    if (!has(nested(offer, "price"))) out.errors.add("missing:offers.price");
    if (!has(nested(offer, "priceCurrency"))) {
      out.warnings.add("missing:offers.priceCurrency");
    }
    if (!has(offer.availability))
      out.warnings.add("missing:offers.availability");
  }
  for (const offer of aggregates) {
    if (!has(offer.lowPrice)) out.errors.add("missing:offers.lowPrice");
    if (!has(offer.priceCurrency)) {
      out.errors.add("missing:offers.priceCurrency");
    }
  }

  for (const rating of objects(product.aggregateRating)) {
    if (!has(rating.ratingValue)) {
      out.errors.add("missing:aggregateRating.ratingValue");
    }
    if (!has(rating.ratingCount) && !has(rating.reviewCount)) {
      out.errors.add("missing:aggregateRating.ratingCountOrReviewCount");
    }
  }
  for (const review of objects(product.review)) {
    if (!has(review.author)) out.errors.add("missing:review.author");
    const rating = objects(review.reviewRating);
    if (!rating.some((entry) => has(entry.ratingValue))) {
      out.errors.add("missing:review.reviewRating.ratingValue");
    }
  }
}

function merchantListing(product: JsonLdNode, out: Messages): void {
  const { offers } = offersOf(product);
  if (!has(product.name)) out.errors.add("missing:name");
  if (!has(product.image)) out.errors.add("missing:image");
  for (const offer of offers) {
    if (!has(nested(offer, "price"))) out.errors.add("missing:offers.price");
    const currency = nested(offer, "priceCurrency");
    if (!has(currency)) out.errors.add("missing:offers.priceCurrency");
    else if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
      out.errors.add("invalid:offers.priceCurrency");
    }
  }

  const everyOffer = (key: string) =>
    offers.every((offer) => has(offer[key]) || has(product[key]));
  if (!offers.every((offer) => has(offer.availability))) {
    out.warnings.add("missing:offers.availability");
  }
  if (!offers.every((offer) => has(offer.itemCondition))) {
    out.warnings.add("missing:offers.itemCondition");
  }
  if (!has(product.brand)) out.warnings.add("missing:brand");
  if (!IDENTIFIERS.some((key) => has(product[key]))) {
    out.warnings.add("missing:gtinOrMpnOrSku");
  }
  if (!has(product.description)) out.warnings.add("missing:description");
  if (!everyOffer("shippingDetails"))
    out.warnings.add("missing:shippingDetails");
  if (!everyOffer("hasMerchantReturnPolicy")) {
    out.warnings.add("missing:hasMerchantReturnPolicy");
  }
}

/* ── Summary ────────────────────────────────────────────────────────────── */

export function summarizeStructuredData(
  scripts: readonly string[],
): StructuredDataSummary {
  const { blocks, parseErrors, nodes } = readJsonLd(scripts);

  const features = new Map<
    StructuredDataFeatureId,
    { items: number } & Messages
  >();
  const feature = (id: StructuredDataFeatureId) => {
    let entry = features.get(id);
    if (!entry) {
      entry = { items: 0, errors: new Set(), warnings: new Set() };
      features.set(id, entry);
    }
    entry.items += 1;
    return entry;
  };

  const types = new Set<string>();
  for (const node of nodes) {
    const own = typesOf(node);
    for (const type of own) types.add(type);
    if (own.includes("BreadcrumbList")) breadcrumb(node, feature("breadcrumb"));
    if (own.includes("Product")) {
      snippet(node, feature("product-snippet"));
      if (offersOf(node).offers.length > 0) {
        merchantListing(node, feature("merchant-listing"));
      }
    }
  }

  const order: StructuredDataFeatureId[] = [
    "breadcrumb",
    "product-snippet",
    "merchant-listing",
  ];
  return {
    blocks,
    parseErrors,
    types: [...types].sort().slice(0, STRUCTURED_DATA_CAP),
    features: order.flatMap((id): StructuredDataFeature[] => {
      const entry = features.get(id);
      return entry
        ? [
            {
              feature: id,
              items: entry.items,
              errors: [...entry.errors].slice(0, STRUCTURED_DATA_CAP),
              warnings: [...entry.warnings].slice(0, STRUCTURED_DATA_CAP),
            },
          ]
        : [];
    }),
  };
}
