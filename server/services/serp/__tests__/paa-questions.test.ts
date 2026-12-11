import { describe, expect, it, vi } from "vitest";

import { collectPaaQuestions, type PaaKeyword } from "../paa-questions";

vi.mock("#server/db", () => ({ db: {} }));

const keyword = (id: string): PaaKeyword => ({
  trackedKeywordCuid: id,
  keyword: id,
  device: "desktop",
  locationCode: 2276,
  languageCode: "de",
});

const keywords = new Map([
  [1, keyword("a")],
  [2, keyword("b")],
]);

const ask = (question: string | null, domain: string | null = null) => ({
  type: "people_also_ask",
  rank: 1,
  domain,
  url: domain ? `https://${domain}/answer` : null,
  title: null,
  blockRankAbsolute: 1,
  question,
});

const day = (serpKeywordId: number, date: string, ...items: unknown[]) => ({
  serpKeywordId,
  date,
  featureItems: items,
});

const isOwn = (source: { domain: string | null }) => source.domain === "me.de";

describe("collectPaaQuestions", () => {
  it("merges a question across keywords and days, widest first", () => {
    const result = collectPaaQuestions(
      [
        day(1, "2026-01-02", ask("What does it cost?"), ask("Only once?")),
        day(1, "2026-01-01", ask("what does it  cost")),
        day(2, "2026-01-03", ask("What does it cost?")),
      ],
      keywords,
      isOwn,
    );

    expect(result.map((q) => q.question)).toEqual([
      "What does it cost?",
      "Only once?",
    ]);
    expect(result[0]).toMatchObject({
      timesSeen: 3,
      firstSeen: "2026-01-01",
      lastSeen: "2026-01-03",
    });
    expect(result[0]!.keywords.map((k) => k.keyword)).toEqual(["a", "b"]);
  });

  it("leaves ownership unknown when no measurement named a source", () => {
    const [question] = collectPaaQuestions(
      [day(1, "2026-01-01", ask("Who?"))],
      keywords,
      isOwn,
    );

    expect(question).toMatchObject({ source: null, ownSource: null });
  });

  it("reports the latest known source and keeps it over sourceless days", () => {
    const [question] = collectPaaQuestions(
      [
        day(1, "2026-01-01", ask("Who?", "other.de")),
        day(1, "2026-01-02", ask("Who?", "me.de")),
        day(1, "2026-01-03", ask("Who?")),
      ],
      keywords,
      isOwn,
    );

    expect(question).toMatchObject({
      source: { domain: "me.de" },
      ownSource: true,
    });
  });

  it("skips other features, empty questions and foreign units", () => {
    const result = collectPaaQuestions(
      [
        day(1, "2026-01-01", ask(null), { type: "local_pack", domain: "x.de" }),
        day(9, "2026-01-01", ask("Not tracked here?")),
      ],
      keywords,
      isOwn,
    );

    expect(result).toEqual([]);
  });
});
