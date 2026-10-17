import { describe, expect, it } from "vitest";

import { ALERT_MAX_POSITION } from "#server/services/notifications/alert-rules";
import { hasMissWorthRechecking } from "#server/services/serp/miss-recheck";
import type { SerpResultItem } from "~~/shared/types/serp-rankings";

function item(rank: number, domain: string): SerpResultItem {
  return {
    rank,
    url: `https://${domain}/`,
    domain,
    title: domain,
  };
}

describe("hasMissWorthRechecking", () => {
  it("rechecks when a tracked domain ranked in the alert range and is now missing", () => {
    expect(
      hasMissWorthRechecking({
        previousItems: [item(1, "other.de"), item(14, "50mm-freunde.de")],
        currentItems: [item(1, "other.de")],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(true);
  });

  it("does not recheck when the domain is still present", () => {
    expect(
      hasMissWorthRechecking({
        previousItems: [item(14, "50mm-freunde.de")],
        currentItems: [item(25, "www.50mm-freunde.de")],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(false);
  });

  it("does not recheck a domain that was already below the alert range", () => {
    expect(
      hasMissWorthRechecking({
        previousItems: [item(ALERT_MAX_POSITION + 1, "50mm-freunde.de")],
        currentItems: [],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(false);
  });

  it("does not recheck without a previous run to compare against", () => {
    expect(
      hasMissWorthRechecking({
        previousItems: null,
        currentItems: [],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(false);
  });

  it("rechecks when any one of several tracking projects lost its rank", () => {
    expect(
      hasMissWorthRechecking({
        previousItems: [item(3, "a.de"), item(9, "b.de")],
        currentItems: [item(3, "a.de")],
        domains: ["a.de", "b.de"],
      }),
    ).toBe(true);
  });
});
