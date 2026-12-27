import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import deOnpageAuditCwv from "~~/i18n/locales/de/onpage-audit-cwv";
import enOnpageAuditCwv from "~~/i18n/locales/en/onpage-audit-cwv";
import {
  structuredDataMessage,
  structuredDataMessageKey,
} from "~~/shared/utils/structured-data-messages";

import { summarizeStructuredData } from "../validate";

const ld = (value: unknown) => JSON.stringify(value);
const feature = (
  scripts: string[],
  id: "breadcrumb" | "product-snippet" | "merchant-listing",
) => summarizeStructuredData(scripts).features.find((f) => f.feature === id);

const crumb = (extra: object = {}) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "Home", item: "https://e.com/" },
    { "@type": "ListItem", position: 2, name: "Shoes" },
  ],
  ...extra,
});

const offer = {
  "@type": "Offer",
  price: "19.90",
  priceCurrency: "EUR",
  availability: "https://schema.org/InStock",
  itemCondition: "https://schema.org/NewCondition",
  shippingDetails: { "@type": "OfferShippingDetails" },
  hasMerchantReturnPolicy: { "@type": "MerchantReturnPolicy" },
};
const product = (extra: object = {}) => ({
  "@context": "https://schema.org",
  "@type": "Product",
  name: "Shoe",
  image: "https://e.com/s.jpg",
  description: "A shoe",
  brand: { "@type": "Brand", name: "B" },
  sku: "1",
  offers: offer,
  ...extra,
});

describe("reading", () => {
  it("counts blocks and invalid JSON", () => {
    const summary = summarizeStructuredData([ld(crumb()), "{ nope", ""]);
    expect(summary).toMatchObject({ blocks: 3, parseErrors: 2 });
  });

  it("reads through comment and CDATA wrappers and a BOM", () => {
    const text = ld(crumb());
    for (const wrapped of [
      `<!-- ${text} -->`,
      `//<![CDATA[\n${text}\n//]]>`,
      `\uFEFF${text}`,
    ]) {
      expect(summarizeStructuredData([wrapped]).parseErrors).toBe(0);
    }
  });

  it("finds types in arrays, @graph and nested objects", () => {
    const summary = summarizeStructuredData([
      ld([{ "@type": "Organization" }]),
      ld({
        "@graph": [
          {
            "@type": ["WebPage", "https://schema.org/ItemPage"],
            mainEntity: product(),
          },
          crumb(),
        ],
      }),
    ]);
    for (const type of [
      "BreadcrumbList",
      "ItemPage",
      "Organization",
      "Product",
      "WebPage",
    ]) {
      expect(summary.types).toContain(type);
    }
    expect(summary.types).not.toContain("https://schema.org/ItemPage");
    expect(summary.features.map((f) => f.feature)).toEqual([
      "breadcrumb",
      "product-snippet",
      "merchant-listing",
    ]);
  });

  it("reports nothing for a page without products or breadcrumbs", () => {
    expect(
      summarizeStructuredData([ld({ "@type": "Organization" })]).features,
    ).toEqual([]);
  });
});

describe("breadcrumb", () => {
  it("accepts a valid trail, the last item without item", () => {
    expect(feature([ld(crumb())], "breadcrumb")).toEqual({
      feature: "breadcrumb",
      items: 1,
      errors: [],
      warnings: [],
    });
  });

  it("accepts a name that sits on item", () => {
    const trail = crumb({
      itemListElement: [
        { position: 1, item: { "@id": "https://e.com/", name: "Home" } },
        { position: 2, item: { "@id": "https://e.com/a", name: "A" } },
      ],
    });
    expect(feature([ld(trail)], "breadcrumb")?.errors).toEqual([]);
  });

  it.each([
    [{ itemListElement: [] }, "missing:itemListElement"],
    [{ itemListElement: undefined }, "missing:itemListElement"],
    [
      {
        itemListElement: [
          { name: "A", item: "https://e.com/" },
          { position: 2, name: "B" },
        ],
      },
      "missing:itemListElement.position",
    ],
    [
      {
        itemListElement: [
          { position: 1, item: "https://e.com/" },
          { position: 2, name: "B" },
        ],
      },
      "missing:itemListElement.name",
    ],
    [
      {
        itemListElement: [
          { position: 1, name: "A" },
          { position: 2, name: "B" },
        ],
      },
      "missing:itemListElement.item",
    ],
  ])("flags %j", (extra, code) => {
    expect(feature([ld(crumb(extra))], "breadcrumb")?.errors).toContain(code);
  });

  it("warns about a short trail and unordered positions", () => {
    const short = crumb({
      itemListElement: [{ position: 1, name: "A" }],
    });
    expect(feature([ld(short)], "breadcrumb")).toMatchObject({
      errors: [],
      warnings: ["too-few:itemListElement"],
    });
    const unordered = crumb({
      itemListElement: [
        { position: 2, name: "A", item: "https://e.com/" },
        { position: 3, name: "B" },
      ],
    });
    expect(feature([ld(unordered)], "breadcrumb")?.warnings).toEqual([
      "order:itemListElement.position",
    ]);
  });
});

describe("product snippet", () => {
  it("accepts a complete product", () => {
    expect(feature([ld(product())], "product-snippet")).toMatchObject({
      errors: [],
      warnings: [],
    });
  });

  it("needs a name and one of review, rating or offers", () => {
    const bare = { "@type": "Product" };
    expect(feature([ld(bare)], "product-snippet")?.errors).toEqual([
      "missing:name",
      "missing:reviewOrAggregateRatingOrOffers",
    ]);
    expect(feature([ld(bare)], "merchant-listing")).toBeUndefined();
  });

  it("judges offers", () => {
    const noPrice = product({ offers: { "@type": "Offer" } });
    expect(feature([ld(noPrice)], "product-snippet")).toMatchObject({
      errors: ["missing:offers.price"],
      warnings: ["missing:offers.priceCurrency", "missing:offers.availability"],
    });
    const specified = product({
      offers: { ...offer, price: undefined, priceSpecification: { price: 3 } },
    });
    expect(feature([ld(specified)], "product-snippet")?.errors).toEqual([]);
    const aggregate = product({ offers: { "@type": "AggregateOffer" } });
    expect(feature([ld(aggregate)], "product-snippet")?.errors).toEqual([
      "missing:offers.lowPrice",
      "missing:offers.priceCurrency",
    ]);
    expect(feature([ld(aggregate)], "merchant-listing")).toBeUndefined();
  });

  it("judges ratings and reviews", () => {
    const rated = product({
      aggregateRating: { "@type": "AggregateRating" },
      review: { "@type": "Review" },
    });
    expect(feature([ld(rated)], "product-snippet")?.errors).toEqual([
      "missing:aggregateRating.ratingValue",
      "missing:aggregateRating.ratingCountOrReviewCount",
      "missing:review.author",
      "missing:review.reviewRating.ratingValue",
    ]);
    const fine = product({
      aggregateRating: { ratingValue: 4, reviewCount: 3 },
      review: [{ author: "A", reviewRating: { ratingValue: 5 } }],
    });
    expect(feature([ld(fine)], "product-snippet")?.errors).toEqual([]);
  });

  it("merges the codes of several products and counts them", () => {
    const result = feature(
      [
        ld([
          product({ name: undefined }),
          product({ name: undefined }),
          product(),
        ]),
      ],
      "product-snippet",
    );
    expect(result).toMatchObject({ items: 3, errors: ["missing:name"] });
  });
});

describe("merchant listing", () => {
  it("accepts a complete product", () => {
    expect(feature([ld(product())], "merchant-listing")).toMatchObject({
      items: 1,
      errors: [],
      warnings: [],
    });
  });

  it("requires name, image, price and a currency code", () => {
    const poor = product({
      name: undefined,
      image: undefined,
      offers: { "@type": "Offer", priceCurrency: "eur" },
    });
    expect(feature([ld(poor)], "merchant-listing")?.errors).toEqual([
      "missing:name",
      "missing:image",
      "missing:offers.price",
      "invalid:offers.priceCurrency",
    ]);
    const noCurrency = product({ offers: { "@type": "Offer", price: 1 } });
    expect(feature([ld(noCurrency)], "merchant-listing")?.errors).toEqual([
      "missing:offers.priceCurrency",
    ]);
  });

  it("lists the recommended fields that are missing", () => {
    const sparse = product({
      brand: undefined,
      sku: undefined,
      description: undefined,
      offers: { "@type": "Offer", price: 1, priceCurrency: "EUR" },
    });
    expect(feature([ld(sparse)], "merchant-listing")?.warnings).toEqual([
      "missing:offers.availability",
      "missing:offers.itemCondition",
      "missing:brand",
      "missing:gtinOrMpnOrSku",
      "missing:description",
      "missing:shippingDetails",
      "missing:hasMerchantReturnPolicy",
    ]);
  });

  it("caps the messages of a feature", () => {
    const many = Array.from({ length: 50 }, () => product());
    expect(feature([ld(many)], "merchant-listing")?.items).toBe(50);
  });
});

describe("@id references", () => {
  const { "@type": _type, ...offerBody } = offer;
  const shoeOffer = { "@id": "#offer", "@type": "Offer", ...offerBody };

  it("judges the node a reference points to, in the same graph", () => {
    const graph = {
      "@context": "https://schema.org",
      "@graph": [product({ offers: { "@id": "#offer" } }), shoeOffer],
    };
    expect(feature([ld(graph)], "product-snippet")).toMatchObject({
      items: 1,
      errors: [],
      warnings: [],
    });
    expect(feature([ld(graph)], "merchant-listing")).toMatchObject({
      items: 1,
      errors: [],
    });
  });

  it("resolves across blocks and keeps a reference to a bad node bad", () => {
    const stub = product({ offers: { "@id": "#offer", "@type": "Offer" } });
    const broken = { "@id": "#offer", "@type": "Offer", availability: "x" };
    expect(
      feature([ld(stub), ld(shoeOffer)], "product-snippet")?.errors,
    ).toEqual([]);
    expect(feature([ld(stub), ld(broken)], "product-snippet")?.errors).toEqual([
      "missing:offers.price",
    ]);
  });

  it("does not judge a typed reference as a node of its own", () => {
    const graph = [
      { "@type": "Product", "@id": "#p" },
      product({ "@id": "#p" }),
      { "@type": "Review", itemReviewed: { "@type": "Product", "@id": "#p" } },
    ];
    expect(feature([ld(graph)], "product-snippet")).toMatchObject({
      items: 1,
      errors: [],
    });
  });

  it("leaves an unresolvable reference as it is", () => {
    const data = product({ offers: { "@id": "#missing" } });
    // A reference carries no price, and nothing on the page defines it.
    expect(feature([ld(data)], "product-snippet")).toMatchObject({ items: 1 });
  });

  it("ends a loop of references", () => {
    const a = { "@id": "#a", "@type": "Thing", knows: { "@id": "#b" } };
    const b = { "@id": "#b", "@type": "Thing", knows: { "@id": "#a" } };
    const summary = summarizeStructuredData([
      ld([a, b, product({ offers: { "@id": "#a" } })]),
    ]);
    expect(summary.types).toContain("Product");
  });
});

describe("structured data message translations (RANKH-187)", () => {
  it("translates every code emitted by validate.ts in de and en", () => {
    const source = readFileSync(resolve(__dirname, "../validate.ts"), "utf8");
    const codes = [
      ...new Set(
        [...source.matchAll(/\.(?:errors|warnings)\.add\(\s*"([^"]+)"\s*\)/g)]
          .map((m) => m[1])
          .filter((code): code is string => Boolean(code)),
      ),
    ];
    expect(codes).toContain("too-few:itemListElement");
    expect(codes.length).toBeGreaterThanOrEqual(20);

    const locales: Array<[string, Record<string, string>]> = [
      ["de", deOnpageAuditCwv.audit.structuredData.messages],
      ["en", enOnpageAuditCwv.audit.structuredData.messages],
    ];

    for (const [locale, messages] of locales) {
      const translate = (key: string) => {
        const suffix = key.replace(/^audit\.structuredData\.messages\./, "");
        return messages[suffix] ?? key;
      };
      for (const code of codes) {
        const key = structuredDataMessageKey(code);
        const translated = structuredDataMessage(code, translate);
        expect(
          translated,
          `Missing ${locale} translation for ${code} (${key})`,
        ).not.toBe(code);
        expect(
          translated.trim().length,
          `Empty ${locale} translation for ${code} (${key})`,
        ).toBeGreaterThan(0);
      }
    }
  });
});
