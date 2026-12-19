import { describe, expect, it } from "vitest";

import { hostOfBingSite, planBingSubmission } from "../submit-plan";

const SITE = "https://www.example.com/";

describe("hostOfBingSite", () => {
  it("reads the host of the verbatim site URL", () => {
    expect(hostOfBingSite("https://WWW.Example.com/")).toBe("www.example.com");
    expect(hostOfBingSite("example.com")).toBe("example.com");
    expect(hostOfBingSite("http://example.com:8080/")).toBe("example.com:8080");
  });
});

describe("planBingSubmission", () => {
  it("accepts URLs of the site host and normalizes them", () => {
    const plan = planBingSubmission(
      ["  https://www.example.com/a#top ", "https://WWW.example.com/b"],
      SITE,
    );
    expect(plan.accepted).toEqual([
      "https://www.example.com/a",
      "https://www.example.com/b",
    ]);
    expect(plan.skipped).toEqual([]);
  });

  it("skips URLs of another host with its reason", () => {
    const plan = planBingSubmission(
      [
        "https://example.com/a",
        "https://www.example.com/b",
        "https://evil.test/",
      ],
      SITE,
    );
    expect(plan.accepted).toEqual(["https://www.example.com/b"]);
    expect(plan.skipped).toEqual([
      { url: "https://example.com/a", reason: "other_host" },
      { url: "https://evil.test/", reason: "other_host" },
    ]);
  });

  it("skips what is not a web URL", () => {
    const plan = planBingSubmission(
      [
        "",
        "not a url",
        "ftp://www.example.com/a",
        "https://u:p@www.example.com/",
      ],
      SITE,
    );
    expect(plan.accepted).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual([
      "invalid_url",
      "invalid_url",
      "invalid_url",
      "invalid_url",
    ]);
  });

  it("drops repeats after normalization, keeping the first", () => {
    const plan = planBingSubmission(
      [
        "https://www.example.com/a",
        "https://www.example.com/a#x",
        "https://www.example.com/b",
      ],
      SITE,
    );
    expect(plan.accepted).toEqual([
      "https://www.example.com/a",
      "https://www.example.com/b",
    ]);
    expect(plan.skipped).toEqual([
      { url: "https://www.example.com/a", reason: "duplicate" },
    ]);
  });

  it("cuts at the batch limit and says so", () => {
    const urls = Array.from(
      { length: 503 },
      (_, i) => `https://www.example.com/p${i}`,
    );
    const plan = planBingSubmission(urls, SITE);
    expect(plan.accepted).toHaveLength(500);
    expect(plan.accepted[499]).toBe("https://www.example.com/p499");
    expect(plan.skipped).toHaveLength(3);
    expect(plan.skipped.every((s) => s.reason === "batch_limit")).toBe(true);
  });

  it("accepts nothing when the site URL has no usable host", () => {
    const plan = planBingSubmission(["https://www.example.com/a"], "");
    expect(plan.accepted).toEqual([]);
    expect(plan.skipped[0]?.reason).toBe("other_host");
  });
});
