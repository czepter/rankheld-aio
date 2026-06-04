import { describe, expect, it } from "vitest";
import {
  normalizeHttpStatusFilter,
  pageMatchesHttpStatus,
} from "../project-page-status";

describe("project page http status filters", () => {
  it("accepts only known http status query values", () => {
    expect(normalizeHttpStatusFilter("2xx")).toBe("2xx");
    expect(normalizeHttpStatusFilter("unknown")).toBe("unknown");
    expect(normalizeHttpStatusFilter("200")).toBeNull();
    expect(normalizeHttpStatusFilter(["4xx"])).toBeNull();
    expect(normalizeHttpStatusFilter(undefined)).toBeNull();
  });

  it("matches pages by http status bucket", () => {
    expect(pageMatchesHttpStatus({ statusCode: 200 }, "2xx")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: 301 }, "3xx")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: 404 }, "4xx")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: 503 }, "5xx")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: null }, "unknown")).toBe(true);
    expect(pageMatchesHttpStatus({}, "unknown")).toBe(true);
    expect(pageMatchesHttpStatus({ statusCode: 404 }, "2xx")).toBe(false);
  });
});
