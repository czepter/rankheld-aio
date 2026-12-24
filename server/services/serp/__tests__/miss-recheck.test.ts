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

const complete = (items: SerpResultItem[]) => ({ items, complete: true });
const short = (items: SerpResultItem[]) => ({ items, complete: false });

describe("hasMissWorthRechecking", () => {
  it("rechecks when a tracked domain ranked in the alert range and is now missing", () => {
    expect(
      hasMissWorthRechecking({
        earlier: [complete([item(1, "other.de"), item(14, "50mm-freunde.de")])],
        currentItems: [item(1, "other.de")],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(true);
  });

  it("does not recheck when the only earlier list ended early without the domain", () => {
    expect(
      hasMissWorthRechecking({
        earlier: [
          short(
            Array.from({ length: 10 }, (_, i) => item(i + 1, `other${i}.de`)),
          ),
        ],
        currentItems: [item(1, "other.de")],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(false);
  });

  it("does not recheck when the domain is still present", () => {
    expect(
      hasMissWorthRechecking({
        earlier: [complete([item(14, "50mm-freunde.de")])],
        currentItems: [item(25, "www.50mm-freunde.de")],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(false);
  });

  it("does not recheck a domain that was already below the alert range", () => {
    expect(
      hasMissWorthRechecking({
        earlier: [complete([item(ALERT_MAX_POSITION + 1, "50mm-freunde.de")])],
        currentItems: [],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(false);
  });

  it("does not recheck without a previous run to compare against", () => {
    expect(
      hasMissWorthRechecking({
        earlier: [],
        currentItems: [],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(false);
  });

  it("rechecks when any one of several tracking projects lost its rank", () => {
    expect(
      hasMissWorthRechecking({
        earlier: [complete([item(3, "a.de"), item(9, "b.de")])],
        currentItems: [item(3, "a.de")],
        domains: ["a.de", "b.de"],
      }),
    ).toBe(true);
  });

  it("looks past a short list to the last known position", () => {
    expect(
      hasMissWorthRechecking({
        earlier: [
          short([item(1, "other.de")]),
          complete([item(11, "50mm-freunde.de")]),
        ],
        currentItems: [item(1, "other.de")],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(true);
  });

  it("stops at a complete list that did not hold the domain", () => {
    expect(
      hasMissWorthRechecking({
        earlier: [
          complete([item(1, "other.de")]),
          complete([item(11, "50mm-freunde.de")]),
        ],
        currentItems: [item(1, "other.de")],
        domains: ["50mm-freunde.de"],
      }),
    ).toBe(false);
  });
});
