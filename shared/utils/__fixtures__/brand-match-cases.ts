import type { BrandMatchSpec, BrandSegment } from "../brand-match";

/**
 * One case table for both implementations of the brand matcher: the pure
 * `classifyBrand` (shared/utils/brand-match.ts) and the SQL predicate
 * `classifiedQueriesSql` (server/repositories/gsc-daily-query.repo.ts). The unit
 * test runs the first, the integration test the second, against the same rows.
 * A row that passes in one and fails in the other is a bug in the twin that
 * drifted.
 */

export type BrandMatchCase = {
  name: string;
  spec: { terms: string[]; rules: BrandMatchSpec["rules"] };
  query: string;
  expected: BrandSegment;
};

const apple = { terms: ["apple"], rules: [] };
const appleNotPie: BrandMatchCase["spec"] = {
  terms: ["apple"],
  rules: [{ effect: "not_brand", mode: "contains", term: "apple pie" }],
};

export const BRAND_MATCH_CASES: BrandMatchCase[] = [
  {
    name: "context term as substring",
    spec: apple,
    query: "apple store",
    expected: "brand",
  },
  {
    name: "unrelated query",
    spec: apple,
    query: "banana bread",
    expected: "non_brand",
  },
  {
    name: "not_brand rule wins over a brand match",
    spec: appleNotPie,
    query: "apple pie rezept",
    expected: "non_brand",
  },
  {
    name: "brand match without the not_brand pattern",
    spec: appleNotPie,
    query: "apple store",
    expected: "brand",
  },
  {
    name: "case and whitespace are normalised",
    spec: apple,
    query: "  APPLE   Store ",
    expected: "brand",
  },
  {
    name: "term with a space matches the query without it",
    spec: { terms: ["müller gmbh"], rules: [] },
    query: "müllergmbh shop",
    expected: "brand",
  },
  {
    name: "compact term matches the query with a space",
    spec: { terms: ["müllergmbh"], rules: [] },
    query: "müller gmbh kontakt",
    expected: "brand",
  },
  {
    name: "umlauts are lower-cased",
    spec: { terms: ["müller"], rules: [] },
    query: "MÜLLER ÖFFNUNGSZEITEN",
    expected: "brand",
  },
  {
    name: "short term matches as a whole word",
    spec: { terms: ["ab"], rules: [] },
    query: "ab shop login",
    expected: "brand",
  },
  {
    name: "short term does not match inside a word",
    spec: { terms: ["ab"], rules: [] },
    query: "kabel kaufen",
    expected: "non_brand",
  },
  {
    name: "short term at the end of the query",
    spec: { terms: ["ab"], rules: [] },
    query: "login ab",
    expected: "brand",
  },
  {
    name: "brand rule, exact",
    spec: {
      terms: [],
      rules: [{ effect: "brand", mode: "exact", term: "acme login" }],
    },
    query: "acme login",
    expected: "brand",
  },
  {
    name: "brand rule, exact does not match a longer query",
    spec: {
      terms: [],
      rules: [{ effect: "brand", mode: "exact", term: "acme login" }],
    },
    query: "acme login problem",
    expected: "non_brand",
  },
  {
    name: "brand rule, starts_with",
    spec: {
      terms: [],
      rules: [{ effect: "brand", mode: "starts_with", term: "acme" }],
    },
    query: "acme preise",
    expected: "brand",
  },
  {
    name: "brand rule, starts_with does not match in the middle",
    spec: {
      terms: [],
      rules: [{ effect: "brand", mode: "starts_with", term: "acme" }],
    },
    query: "preise acme",
    expected: "non_brand",
  },
  {
    name: "brand rule, contains",
    spec: {
      terms: [],
      rules: [{ effect: "brand", mode: "contains", term: "acme" }],
    },
    query: "preise acme gmbh",
    expected: "brand",
  },
  {
    name: "not_brand exact only removes the exact query",
    spec: {
      terms: ["apple"],
      rules: [{ effect: "not_brand", mode: "exact", term: "apple" }],
    },
    query: "apple",
    expected: "non_brand",
  },
  {
    name: "not_brand exact leaves a longer brand query alone",
    spec: {
      terms: ["apple"],
      rules: [{ effect: "not_brand", mode: "exact", term: "apple" }],
    },
    query: "apple store",
    expected: "brand",
  },
  {
    name: "not_brand starts_with",
    spec: {
      terms: ["apple"],
      rules: [
        { effect: "not_brand", mode: "starts_with", term: "apple cider" },
      ],
    },
    query: "apple cider vinegar",
    expected: "non_brand",
  },
  {
    name: "no terms and no rules: nothing is brand",
    spec: { terms: [], rules: [] },
    query: "apple store",
    expected: "non_brand",
  },
  {
    name: "only a not_brand rule: nothing is brand",
    spec: {
      terms: [],
      rules: [{ effect: "not_brand", mode: "contains", term: "pie" }],
    },
    query: "apple pie",
    expected: "non_brand",
  },
  {
    name: "a second term matches when the first does not",
    spec: { terms: ["acme", "acmeshop"], rules: [] },
    query: "acmeshop gutschein",
    expected: "brand",
  },
  {
    name: "term with a percent sign and an underscore matches literally",
    spec: { terms: ["100%_pure"], rules: [] },
    query: "100%_pure honey",
    expected: "brand",
  },
  {
    name: "percent sign is not a wildcard",
    spec: { terms: ["100%pure"], rules: [] },
    query: "100 anything pure",
    expected: "non_brand",
  },
  {
    name: "no-break space between the words of an exact rule",
    spec: {
      terms: [],
      rules: [{ effect: "brand", mode: "exact", term: "acme shop" }],
    },
    query: "acme\u00a0shop",
    expected: "brand",
  },
  {
    name: "ideographic space and byte order mark around an exact rule",
    spec: {
      terms: [],
      rules: [{ effect: "brand", mode: "exact", term: "acme shop" }],
    },
    query: "\ufeff\u3000acme\u3000\u3000shop\u3000",
    expected: "brand",
  },
  {
    name: "narrow no-break space and line separator inside a starts_with rule",
    spec: {
      terms: [],
      rules: [
        { effect: "brand", mode: "starts_with", term: "acme shop login" },
      ],
    },
    query: "acme\u202fshop\u2028login now",
    expected: "brand",
  },
  {
    name: "tab and newline between the words of a context term",
    spec: { terms: ["acme shop"], rules: [] },
    query: "acme\t\nshop gutschein",
    expected: "brand",
  },
];
