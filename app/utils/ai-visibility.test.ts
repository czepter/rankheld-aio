/* The rules behind every cell of the AI visibility pages (RANKH-110). */
import { describe, expect, it } from "vitest";

import type {
  AiVisibilityQuestionDetailDto,
  AiVisibilityResultDto,
} from "~~/shared/types/ai-visibility";

import {
  RESULT_LOOK,
  failedEngines,
  hasEarlierResults,
  historyBlocks,
  isOwnDomain,
  markBrand,
  nextRunDay,
  orderEngines,
  resultKind,
  resultRows,
  runProgress,
  safeHref,
  skipReason,
  splitVariants,
} from "./ai-visibility";

const result = (
  over: Partial<AiVisibilityResultDto> = {},
): AiVisibilityResultDto => ({
  questionCuid: "q1",
  questionState: "active",
  versionId: 1,
  questionText: "Welcher Fotograf in Jena?",
  engine: "chatgpt",
  periodStart: "2026-12-21",
  runCreatedAt: `${over.periodStart ?? "2026-12-21"}T07:00:00.000Z`,
  state: "done",
  mentioned: true,
  linked: true,
  failureCode: null,
  date: "2026-12-21T08:00:00.000Z",
  ...over,
});

describe("resultKind", () => {
  it("tells no answer, not mentioned and failed apart", () => {
    const noAnswer = resultKind(
      result({ state: "no_answer", mentioned: null, linked: null }),
    );
    const notMentioned = resultKind(
      result({ mentioned: false, linked: false }),
    );
    const failed = resultKind(
      result({
        state: "failed",
        mentioned: null,
        linked: null,
        failureCode: "timeout",
      }),
    );

    expect([noAnswer, notMentioned, failed]).toEqual([
      "noAnswer",
      "notMentioned",
      "failed",
    ]);
    /* Never told apart by colour alone: each has its own icon. */
    const icons = new Set(
      [noAnswer, notMentioned, failed].map((kind) => RESULT_LOOK[kind].icon),
    );
    expect(icons.size).toBe(3);
  });

  it("names every finding of a checked answer", () => {
    expect(resultKind(result())).toBe("mentionedLinked");
    expect(resultKind(result({ linked: false }))).toBe("mentioned");
    expect(resultKind(result({ mentioned: false }))).toBe("linked");
  });

  it("never reads a failure or a gap as 'not mentioned'", () => {
    expect(
      resultKind(result({ state: "failed", mentioned: null, linked: null })),
    ).toBe("failed");
    /* `done` without findings is broken data, not a no. */
    expect(resultKind(result({ mentioned: null, linked: null }))).toBe(
      "failed",
    );
    expect(resultKind(result({ state: "surprise" as never }))).toBe("failed");
  });

  it("shows a limit refusal as skipped, a running one as pending, none as unchecked", () => {
    expect(
      resultKind(
        result({
          state: "failed",
          mentioned: null,
          linked: null,
          failureCode: "spend_limit:project_month",
        }),
      ),
    ).toBe("skipped");
    expect(resultKind(result({ state: "pending" }))).toBe("pending");
    expect(resultKind(null)).toBe("unchecked");
  });
});

describe("resultRows", () => {
  it("keeps the answers of an older wording out of the current row", () => {
    const rows = resultRows(
      [{ cuid: "q1", versionId: 2 }],
      [
        result({ versionId: 1, periodStart: "2026-12-14" }),
        result({ versionId: 2, engine: "gemini", mentioned: false }),
      ],
      ["chatgpt", "gemini"],
    );

    expect(rows[0]!.cells.chatgpt).toBeNull();
    expect(rows[0]!.cells.gemini?.versionId).toBe(2);
  });

  it("takes the newest week per AI search", () => {
    const rows = resultRows(
      [{ cuid: "q1" }],
      [
        result({ periodStart: "2026-12-14", mentioned: false }),
        result({ periodStart: "2026-12-21" }),
      ],
      ["chatgpt"],
    );
    expect(rows[0]!.cells.chatgpt?.periodStart).toBe("2026-12-21");
  });
});

describe("runs", () => {
  it("counts the answers that are in while a run collects them", () => {
    const run = {
      periodStart: "2026-12-21",
      createdAt: "2026-12-21T07:00:00.000Z",
      state: "running" as const,
      skipReason: null,
    };
    expect(
      runProgress(run, [
        result(),
        result({ engine: "gemini", state: "pending" }),
        result({ periodStart: "2026-12-14" }),
      ]),
    ).toEqual({ done: 1, total: 2 });
    expect(runProgress({ ...run, state: "done" }, [result()])).toBeNull();
  });

  it("finds an AI search whose every answer of the run failed", () => {
    const run = {
      periodStart: "2026-12-21",
      createdAt: "2026-12-21T07:00:00.000Z",
      state: "done" as const,
      skipReason: null,
    };
    const failed = { state: "failed" as const, mentioned: null, linked: null };
    expect(
      failedEngines(
        run,
        [
          result({ engine: "gemini", ...failed }),
          result({ engine: "gemini", questionCuid: "q2", ...failed }),
          result(),
          result({ questionCuid: "q2", engine: "chatgpt", ...failed }),
        ],
        ["chatgpt", "gemini"],
      ),
    ).toEqual(["gemini"]);
  });

  it("reads the skip reasons of the run", () => {
    expect(skipReason("spend_limit:project_month")).toBe("projectMonth");
    expect(skipReason("spend_limit:account_month")).toBe("accountMonth");
    expect(skipReason("spend_limit:instance_day")).toBe("instanceDay");
    expect(skipReason(null)).toBe("other");
    expect(skipReason("something_new")).toBe("other");
  });

  it("puts the next run on the coming Monday", () => {
    expect(nextRunDay(new Date("2026-12-24T12:00:00Z"))).toBe("2026-12-28");
    expect(nextRunDay(new Date("2026-12-28T12:00:00Z"))).toBe("2027-01-04");
    expect(nextRunDay(new Date("2026-12-27T23:00:00Z"))).toBe("2026-12-28");
  });

  it("orders the AI searches as the table does", () => {
    expect(
      orderEngines(["google_ai_mode", "new", "chatgpt", "gemini"]),
    ).toEqual(["chatgpt", "gemini", "google_ai_mode", "new"]);
  });
});

describe("foreign content", () => {
  it("keeps only http and https links", () => {
    expect(safeHref("https://beispiel-studio.de/hochzeit")).toBe(
      "https://beispiel-studio.de/hochzeit",
    );
    expect(safeHref("http://example.org")).toBe("http://example.org/");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,<b>x</b>")).toBeNull();
    expect(safeHref("//evil.example")).toBeNull();
    expect(safeHref("")).toBeNull();
  });

  it("splits the answer into text pieces and leaves markup as text", () => {
    const parts = markBrand(
      'Beispiel Studio <img src=x onerror="alert(1)"> und beispiel studio.',
      ["Beispiel Studio"],
    );
    expect(parts).toEqual([
      { text: "Beispiel Studio", mark: true },
      { text: ' <img src=x onerror="alert(1)"> und ', mark: false },
      { text: "beispiel studio", mark: true },
      { text: ".", mark: false },
    ]);
  });

  it("marks whole words only", () => {
    expect(markBrand("Beispielstudios", ["Beispielstudio"])).toEqual([
      { text: "Beispielstudios", mark: false },
    ]);
  });

  it("knows the own domain and its subdomains, not a lookalike", () => {
    expect(isOwnDomain("www.beispiel-studio.de", "beispiel-studio.de")).toBe(
      true,
    );
    expect(isOwnDomain("blog.beispiel-studio.de", "beispiel-studio.de")).toBe(
      true,
    );
    expect(isOwnDomain("notbeispiel-studio.de", "beispiel-studio.de")).toBe(
      false,
    );
    expect(
      isOwnDomain("beispiel-studio.de.evil.com", "beispiel-studio.de"),
    ).toBe(false);
  });

  it("reads the spellings from one comma list", () => {
    expect(
      splitVariants(" Beispielstudio, ,Studio Beispiel, beispielstudio"),
    ).toEqual(["Beispielstudio", "Studio Beispiel"]);
  });
});

describe("historyBlocks", () => {
  it("cuts the runs where the wording changed and names the old one", () => {
    const detail: Pick<AiVisibilityQuestionDetailDto, "versions" | "results"> =
      {
        versions: [
          {
            id: 1,
            text: "Hochzeitsfotograf Jena",
            createdAt: "2026-11-01T00:00:00Z",
          },
          {
            id: 2,
            text: "Welcher Fotograf in Jena?",
            createdAt: "2026-12-10T00:00:00Z",
          },
        ],
        results: [
          { ...result({ versionId: 2 }), answerText: "a", sources: [] },
          {
            ...result({ versionId: 2, periodStart: "2026-12-14" }),
            answerText: "b",
            sources: [],
          },
          {
            ...result({
              versionId: 1,
              periodStart: "2026-12-07",
              /* Taken over on the Wednesday of its week. */
              runCreatedAt: "2026-12-09T15:00:00.000Z",
              questionText: "Hochzeitsfotograf Jena",
            }),
            answerText: "c",
            sources: [],
          },
          {
            ...result({ versionId: 2, engine: "gemini" }),
            answerText: "d",
            sources: [],
          },
        ],
      };

    const blocks = historyBlocks(detail, "chatgpt");

    expect(blocks.map((block) => block.versionId)).toEqual([2, 1]);
    expect(blocks[0]!.oldText).toBeNull();
    expect(blocks[0]!.results.map((item) => item.answerText)).toEqual([
      "a",
      "b",
    ]);
    expect(blocks[1]).toMatchObject({
      oldText: "Hochzeitsfotograf Jena",
      /* The day the last run of that wording took place, not its Monday. */
      until: "2026-12-09T15:00:00.000Z",
    });
  });
});

describe("hasEarlierResults", () => {
  const skipped = { periodStart: "2026-12-21" };

  it("is false without any result, or without a run", () => {
    expect(hasEarlierResults(skipped, [])).toBe(false);
    expect(hasEarlierResults(null, [result()])).toBe(false);
  });

  it("is false when the only results are of the run's own week", () => {
    expect(hasEarlierResults(skipped, [result()])).toBe(false);
  });

  it("is true with a result from a week before", () => {
    expect(
      hasEarlierResults(skipped, [result({ periodStart: "2026-12-14" })]),
    ).toBe(true);
  });
});
