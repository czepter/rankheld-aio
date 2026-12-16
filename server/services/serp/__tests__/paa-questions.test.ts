import { describe, expect, it, vi } from "vitest";

import {
  collectPaaQuestions,
  listPaaQuestionsForMcp,
  type PaaKeyword,
} from "../paa-questions";

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/services/projects/ownership", () => ({
  requireOwnedProject: async () => ({ id: 1, rootUrl: "https://me.de" }),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProjectOrderedByCreatedAtDesc: async () => [
    { cuid: "mine", serpKeywordId: 1, keyword: "k" },
  ],
}));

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

describe("listPaaQuestionsForMcp", () => {
  it("answers not_found for a keyword the project does not track", async () => {
    await expect(
      listPaaQuestionsForMcp({
        userId: "u1",
        projectCuid: "p1",
        trackedKeywordCuid: "someone-elses",
        from: "2026-01-01",
        to: "2026-01-31",
        limit: 10,
      }),
    ).resolves.toEqual({ status: "not_found" });
  });
});

describe("collectPaaQuestions", () => {
  it("carries the latest answer text and further sources of an opened question", () => {
    const opened = {
      ...ask("What does it cost?", "a.de"),
      description: "About 50 euros.",
      otherSources: [
        {
          domain: "b.de",
          url: "https://b.de/x",
          title: null,
          description: null,
          featuredTitle: null,
        },
      ],
    };
    const [result] = collectPaaQuestions(
      [
        day(1, "2026-01-01", opened),
        day(1, "2026-01-02", ask("What does it cost?")),
      ],
      keywords,
      isOwn,
    );
    expect(result!.answer).toBe("About 50 euros.");
    expect(result!.source).toMatchObject({ domain: "a.de" });
    expect(result!.otherSources).toHaveLength(1);
  });

  it("leaves answer empty for a question that was never opened", () => {
    const [result] = collectPaaQuestions(
      [day(1, "2026-01-01", ask("Why?"))],
      keywords,
      isOwn,
    );
    expect(result).toMatchObject({ answer: null, otherSources: [] });
  });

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
