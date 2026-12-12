import { describe, expect, it } from "vitest";

import { createTablesFakeProvider } from "../backlink-tables-fake-provider";

const BASE = "https://api.example.test";

async function ask(
  fake: ReturnType<typeof createTablesFakeProvider>,
  endpoint: "backlinks" | "referring_domains" | "domain_pages",
  body: Record<string, unknown>,
) {
  const result = await fake.transport({
    url: `${BASE}/v3/backlinks/${endpoint}/live`,
    method: "POST",
    headers: {},
    body: JSON.stringify([body]),
  } as never);
  return (
    result as { json: { tasks: { status_code: number; result: unknown[] }[] } }
  ).json.tasks[0]!;
}

describe("backlink tables fake provider", () => {
  it("answers a valid request and counts it as sent", async () => {
    const fake = createTablesFakeProvider();
    const task = await ask(fake, "backlinks", {
      target: "example.com",
      limit: 5,
      order_by: ["rank,desc"],
    });
    expect(task.status_code).toBe(20000);
    expect(fake.sent).toHaveLength(1);
    expect(fake.refused).toHaveLength(0);
  });

  it("refuses what the real endpoints refuse, at cost 0", async () => {
    const fake = createTablesFakeProvider();
    const conditions = (count: number) =>
      Array.from({ length: count }, (_, i) => ["rank", ">=", i]).flatMap(
        (condition, i) => (i === 0 ? [condition] : ["and", condition]),
      );
    const bad: [string, Record<string, unknown>][] = [
      ["unknown field", { target: "example.com", nope: 1 }],
      ["www target", { target: "www.example.com" }],
      ["limit 1001", { target: "example.com", limit: 1001 }],
      ["offset 20001", { target: "example.com", offset: 20_001 }],
      [
        "four order rules",
        {
          target: "example.com",
          order_by: ["rank,asc", "rank,desc", "rank,asc", "rank,desc"],
        },
      ],
      ["unknown sort field", { target: "example.com", order_by: ["nope,asc"] }],
      [
        "unknown filter field",
        { target: "example.com", filters: ["nope", "=", 1] },
      ],
      [
        "regex on a number",
        { target: "example.com", filters: ["rank", "regex", "1"] },
      ],
      [
        "like on a boolean",
        { target: "example.com", filters: ["dofollow", "like", "t%"] },
      ],
      [
        "regex above 1000",
        {
          target: "example.com",
          filters: ["url_from", "regex", "a".repeat(1001)],
        },
      ],
      [
        "look-around",
        { target: "example.com", filters: ["url_from", "regex", "(?=a)b"] },
      ],
      ["nine conditions", { target: "example.com", filters: conditions(9) }],
      [
        "backlinks_filters on backlinks",
        {
          target: "example.com",
          backlinks_filters: ["backlink_spam_score", "<", 40],
        },
      ],
      [
        "token from another request",
        { target: "example.com", search_after_token: "bogus" },
      ],
    ];
    for (const [name, body] of bad) {
      const task = await ask(fake, "backlinks", body);
      expect({ name, status: task.status_code }).toEqual({
        name,
        status: 40501,
      });
    }
    expect(fake.sent).toHaveLength(0);
    expect(fake.refused).toHaveLength(bad.length);
  });

  it("takes eight conditions and refuses a token with other parameters", async () => {
    const fake = createTablesFakeProvider();
    const eight = Array.from({ length: 8 }, (_, i) => [
      "rank",
      ">=",
      i,
    ]).flatMap((condition, i) => (i === 0 ? [condition] : ["and", condition]));
    expect(
      (await ask(fake, "backlinks", { target: "example.com", filters: eight }))
        .status_code,
    ).toBe(20000);

    const first = await ask(fake, "backlinks", {
      target: "example.com",
      limit: 5,
    });
    const token = (first.result[0] as { search_after_token: string })
      .search_after_token;
    expect(
      (
        await ask(fake, "backlinks", {
          target: "example.com",
          limit: 5,
          search_after_token: token,
        })
      ).status_code,
    ).toBe(20000);
    expect(
      (
        await ask(fake, "backlinks", {
          target: "example.com",
          limit: 6,
          search_after_token: token,
        })
      ).status_code,
    ).toBe(40501);
  });

  it("serves the domains and the pages from the same links", async () => {
    const fake = createTablesFakeProvider();
    const domains = await ask(fake, "referring_domains", {
      target: "example.com",
    });
    const pages = await ask(fake, "domain_pages", { target: "example.com" });
    expect((domains.result[0] as { total_count: number }).total_count).toBe(6);
    expect((pages.result[0] as { total_count: number }).total_count).toBe(3);
  });
});
