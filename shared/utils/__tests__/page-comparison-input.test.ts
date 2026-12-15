import { describe, expect, it } from "vitest";

import {
  createPageComparisonBodySchema,
  pageComparisonBacklinksBodySchema,
  pageComparisonBacklinksEstimateBodySchema,
  pageComparisonGetQuerySchema,
  pageComparisonListQuerySchema,
} from "../page-comparison-input";

const own = "https://www.fotograf-beispiel.de/hochzeit";
const rival = "https://anderer-fotograf.example/hochzeitsfotos";

const parseCreate = (body: unknown) =>
  createPageComparisonBodySchema.safeParse(body);

describe("createPageComparisonBodySchema", () => {
  it("accepts one and two rivals", () => {
    expect(parseCreate({ ownUrl: own, rivalUrls: [rival] }).success).toBe(true);
    expect(
      parseCreate({ ownUrl: own, rivalUrls: [rival, "http://b.example/x"] })
        .success,
    ).toBe(true);
  });

  it("trims the URLs", () => {
    const parsed = parseCreate({ ownUrl: ` ${own} `, rivalUrls: [rival] });
    expect(parsed.success && parsed.data.ownUrl).toBe(own);
  });

  it("refuses no rival and three rivals", () => {
    expect(parseCreate({ ownUrl: own, rivalUrls: [] }).success).toBe(false);
    expect(
      parseCreate({ ownUrl: own, rivalUrls: [rival, rival, rival] }).success,
    ).toBe(false);
  });

  it("refuses a missing own URL", () => {
    expect(parseCreate({ rivalUrls: [rival] }).success).toBe(false);
  });

  it.each(["ftp://fotograf.example/", "javascript:alert(1)", "kein url", ""])(
    "refuses %j as a URL",
    (bad) => {
      expect(parseCreate({ ownUrl: bad, rivalUrls: [rival] }).success).toBe(
        false,
      );
      expect(parseCreate({ ownUrl: own, rivalUrls: [bad] }).success).toBe(
        false,
      );
    },
  );

  it("refuses a URL longer than 2048 characters", () => {
    const long = `https://fotograf.example/${"a".repeat(2048)}`;
    expect(parseCreate({ ownUrl: long, rivalUrls: [rival] }).success).toBe(
      false,
    );
  });

  it("refuses an extra key", () => {
    expect(
      parseCreate({ ownUrl: own, rivalUrls: [rival], device: "mobile" })
        .success,
    ).toBe(false);
  });
});

describe("pageComparisonListQuerySchema", () => {
  it("defaults the limit to 20 and coerces a query string", () => {
    const empty = pageComparisonListQuerySchema.parse({});
    expect(empty.limit).toBe(20);
    expect(pageComparisonListQuerySchema.parse({ limit: "5" }).limit).toBe(5);
  });

  it("bounds the limit and the cursor", () => {
    expect(
      pageComparisonListQuerySchema.safeParse({ limit: "0" }).success,
    ).toBe(false);
    expect(
      pageComparisonListQuerySchema.safeParse({ limit: "51" }).success,
    ).toBe(false);
    expect(
      pageComparisonListQuerySchema.safeParse({ before: "x".repeat(41) })
        .success,
    ).toBe(false);
    expect(pageComparisonListQuerySchema.safeParse({ extra: 1 }).success).toBe(
      false,
    );
  });
});

describe("pageComparisonGetQuerySchema", () => {
  it("accepts terms=all only", () => {
    expect(pageComparisonGetQuerySchema.safeParse({}).success).toBe(true);
    expect(
      pageComparisonGetQuerySchema.safeParse({ terms: "all" }).success,
    ).toBe(true);
    expect(
      pageComparisonGetQuerySchema.safeParse({ terms: "some" }).success,
    ).toBe(false);
  });
});

describe("backlink body schemas", () => {
  it("accepts slots 0 to 2 and refuses others", () => {
    const parse = (slots: number[]) =>
      pageComparisonBacklinksEstimateBodySchema.safeParse({ slots }).success;
    expect(parse([0, 1, 2])).toBe(true);
    expect(parse([3])).toBe(false);
    expect(parse([])).toBe(false);
    expect(parse([0, 1, 2, 0])).toBe(false);
  });

  it("carries the consent fields on the run body only", () => {
    expect(
      pageComparisonBacklinksBodySchema.safeParse({
        refresh: true,
        confirmed: true,
      }).success,
    ).toBe(true);
    expect(
      pageComparisonBacklinksEstimateBodySchema.safeParse({ confirmed: true })
        .success,
    ).toBe(false);
  });
});
