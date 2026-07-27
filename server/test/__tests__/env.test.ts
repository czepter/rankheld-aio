import { describe, expect, it } from "vitest";

import {
  resolveTestDatabaseUrl,
  resolveTestDatabaseUrlIdempotent,
} from "#server/test/env";

const TEST_URL = "postgres://app:app@127.0.0.1:5433/app_test";
const DEV_URL = "postgres://app:app@127.0.0.1:5432/app";

describe("resolveTestDatabaseUrl", () => {
  it("returns the test url when set and distinct from DATABASE_URL", () => {
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: TEST_URL,
        DATABASE_URL: DEV_URL,
      }),
    ).toBe(TEST_URL);
  });

  it("returns null when unset outside CI", () => {
    expect(resolveTestDatabaseUrl({ DATABASE_URL: DEV_URL })).toBeNull();
  });

  it("throws when unset in CI", () => {
    expect(() =>
      resolveTestDatabaseUrl({ CI: "true", DATABASE_URL: DEV_URL }),
    ).toThrow(/TEST_DATABASE_URL is required in CI/);
  });

  it("throws when it matches DATABASE_URL", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: DEV_URL,
        DATABASE_URL: DEV_URL,
      }),
    ).toThrow(/must not equal DATABASE_URL/);
  });

  it("ignores surrounding whitespace when comparing urls", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: ` ${DEV_URL} `,
        DATABASE_URL: DEV_URL,
      }),
    ).toThrow(/must not equal DATABASE_URL/);
  });

  it("rejects a database whose name does not end in _test", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "postgres://app:app@localhost:5432/rankheld_d4s",
        DATABASE_URL: DEV_URL,
      }),
    ).toThrow(/must name a database ending in _test/);
  });

  it("accepts a _test database on the shared instance", () => {
    const shared = "postgres://app:app@localhost:5432/rankheld_aio_test";
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: shared,
        DATABASE_URL: DEV_URL,
      }),
    ).toBe(shared);
  });

  it("ignores query parameters when checking the database name", () => {
    const shared =
      "postgres://app:app@localhost:5432/rankheld_aio_test?sslmode=disable";
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: shared,
        DATABASE_URL: DEV_URL,
      }),
    ).toBe(shared);
  });

  it("rejects a query string containing a slash that fakes a _test tail", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL:
          "postgres://adonisjs:x@localhost:5432/rankheld_d4s?options=/x_test",
        DATABASE_URL: DEV_URL,
      }),
    ).toThrow(/must name a database ending in _test/);
  });

  it("accepts a trailing-slash URL naming a valid _test database", () => {
    const shared = "postgres://user:pw@localhost:5432/rankheld_aio_test/";
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: shared,
        DATABASE_URL: DEV_URL,
      }),
    ).toBe(shared);
  });

  it("rejects a malformed URL (fails closed)", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "not a url at all",
        DATABASE_URL: DEV_URL,
      }),
    ).toThrow(/must name a database ending in _test/);
  });
});

describe("resolveTestDatabaseUrlIdempotent", () => {
  it("throws when TEST_DATABASE_URL equals DATABASE_URL but names a non-_test database", () => {
    const sharedDevUrl = "postgres://u:p@localhost:5432/rankheld_aio";
    expect(() =>
      resolveTestDatabaseUrlIdempotent({
        TEST_DATABASE_URL: sharedDevUrl,
        DATABASE_URL: sharedDevUrl,
      }),
    ).toThrow(/must name a database ending in _test/);
  });

  it("returns the url when both are equal and the name ends in _test", () => {
    const sharedTestUrl = "postgres://u:p@localhost:5432/rankheld_aio_test";
    expect(
      resolveTestDatabaseUrlIdempotent({
        TEST_DATABASE_URL: sharedTestUrl,
        DATABASE_URL: sharedTestUrl,
      }),
    ).toBe(sharedTestUrl);
  });

  it("throws on an unparseable URL even when both are equal (fail closed)", () => {
    const malformed = "not a url at all";
    expect(() =>
      resolveTestDatabaseUrlIdempotent({
        TEST_DATABASE_URL: malformed,
        DATABASE_URL: malformed,
      }),
    ).toThrow(/must name a database ending in _test/);
  });

  it("delegates to resolveTestDatabaseUrl when not already rewritten", () => {
    expect(
      resolveTestDatabaseUrlIdempotent({
        TEST_DATABASE_URL: TEST_URL,
        DATABASE_URL: DEV_URL,
      }),
    ).toBe(TEST_URL);
  });
});
