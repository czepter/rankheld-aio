import { describe, expect, it } from "vitest";

import { planCards, type JudgedStep, type StoredStep } from "../plan";

const evaluation = (applies: boolean, evidenceDate = "2026-12-10") => ({
  applies,
  params: {},
  suggestions: [],
  nextCheck: null,
  evidenceDate,
});

const judged = (
  key: JudgedStep["key"],
  result: JudgedStep["result"],
): JudgedStep => ({ key, source: "audit", result });

const stored = (
  key: StoredStep["key"],
  status: "open" | "done",
  doneAt: string | null = null,
): StoredStep => ({
  key,
  source: "audit",
  status,
  params: {},
  suggestions: [],
  nextCheck: null,
  doneAt,
});

describe("planCards", () => {
  it("inserts a card with the steps that apply", () => {
    const plan = planCards({
      existingOpen: [],
      candidates: [
        {
          pageUrl: "/a",
          candidate: "c",
          judged: [
            judged("shorten-title", evaluation(true)),
            judged("expand-content", evaluation(false)),
            judged("add-alt-texts", null),
          ],
        },
      ],
    });
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      kind: "insert",
      outcome: { state: "open" },
    });
    expect(
      plan[0]?.kind === "insert" && plan[0].steps.map((step) => step.key),
    ).toEqual(["shorten-title"]);
  });

  it("marks an open step done with the date of the data that showed it", () => {
    const plan = planCards({
      existingOpen: [
        {
          id: 1,
          pageUrl: "/a",
          steps: [
            stored("shorten-title", "open"),
            stored("expand-content", "open"),
          ],
        },
      ],
      candidates: [
        {
          pageUrl: "/a",
          candidate: "c",
          judged: [
            judged("shorten-title", evaluation(false, "2026-12-08")),
            judged("expand-content", evaluation(true)),
          ],
        },
      ],
    });
    const entry = plan[0];
    expect(entry?.kind).toBe("update");
    if (entry?.kind !== "update") return;
    expect(
      entry.steps.find((step) => step.key === "shorten-title"),
    ).toMatchObject({
      status: "done",
      doneAt: "2026-12-08",
    });
    expect(entry.outcome).toEqual({ state: "open", doneAt: null });
  });

  it("keeps a step that cannot be judged as it was", () => {
    const plan = planCards({
      existingOpen: [
        { id: 1, pageUrl: "/a", steps: [stored("shorten-title", "open")] },
      ],
      candidates: [
        {
          pageUrl: "/a",
          candidate: "c",
          judged: [judged("shorten-title", null)],
        },
      ],
    });
    const entry = plan[0];
    expect(entry?.kind === "update" && entry.steps[0]).toMatchObject({
      status: "open",
    });
  });

  it("reopens a done step that applies again", () => {
    const plan = planCards({
      existingOpen: [
        {
          id: 1,
          pageUrl: "/a",
          steps: [
            stored("shorten-title", "done", "2026-12-01"),
            stored("expand-content", "open"),
          ],
        },
      ],
      candidates: [
        {
          pageUrl: "/a",
          candidate: "c",
          judged: [
            judged("shorten-title", evaluation(true)),
            judged("expand-content", evaluation(true)),
          ],
        },
      ],
    });
    const entry = plan[0];
    expect(
      entry?.kind === "update" &&
        entry.steps.map((step) => [step.key, step.status, step.doneAt]),
    ).toEqual([
      ["shorten-title", "open", null],
      ["expand-content", "open", null],
    ]);
  });

  it("finishes the card when its last step is done, dated by the latest step", () => {
    const plan = planCards({
      existingOpen: [
        {
          id: 1,
          pageUrl: "/a",
          steps: [
            stored("shorten-title", "done", "2026-12-01"),
            stored("expand-content", "open"),
          ],
        },
      ],
      candidates: [
        {
          pageUrl: "/a",
          candidate: "c",
          judged: [
            judged("shorten-title", evaluation(false)),
            judged("expand-content", evaluation(false, "2026-12-09")),
          ],
        },
      ],
    });
    const entry = plan[0];
    expect(entry?.kind === "update" && entry.outcome).toEqual({
      state: "done",
      doneAt: "2026-12-09",
    });
  });

  it("deletes an open card whose page left the candidates when nothing was done", () => {
    const plan = planCards({
      existingOpen: [
        { id: 7, pageUrl: "/gone", steps: [stored("shorten-title", "open")] },
      ],
      candidates: [],
    });
    expect(plan).toEqual([{ kind: "delete", id: 7, pageUrl: "/gone" }]);
  });

  it("moves a card with done steps to done when its page left the candidates", () => {
    const plan = planCards({
      existingOpen: [
        {
          id: 7,
          pageUrl: "/gone",
          steps: [
            stored("shorten-title", "done", "2026-12-03"),
            stored("expand-content", "open"),
          ],
        },
      ],
      candidates: [],
    });
    expect(plan[0]).toMatchObject({
      kind: "update",
      id: 7,
      candidate: null,
      outcome: { state: "done", doneAt: "2026-12-03" },
    });
  });

  it("opens a new card for a page whose earlier card is done", () => {
    // Done cards are not in `existingOpen`, so the page is inserted afresh.
    const plan = planCards({
      existingOpen: [],
      candidates: [
        {
          pageUrl: "/a",
          candidate: "c",
          judged: [judged("shorten-title", evaluation(true))],
        },
      ],
    });
    expect(plan[0]?.kind).toBe("insert");
  });

  it("never inserts a card without an applicable step", () => {
    const plan = planCards({
      existingOpen: [],
      candidates: [
        {
          pageUrl: "/a",
          candidate: "c",
          judged: [
            judged("track-top-query", evaluation(false)),
            judged("shorten-title", null),
          ],
        },
      ],
    });
    expect(plan).toEqual([]);
  });

  it("keeps existing cards past the cap and only limits new ones", () => {
    const candidate = (pageUrl: string) => ({
      pageUrl,
      candidate: pageUrl,
      judged: [judged("shorten-title", evaluation(true))],
    });
    const plan = planCards({
      maxOpenCards: 2,
      existingOpen: [
        { id: 1, pageUrl: "/old", steps: [stored("shorten-title", "open")] },
      ],
      candidates: [candidate("/new1"), candidate("/old"), candidate("/new2")],
    });
    expect(plan.map((entry) => [entry.kind, entry.pageUrl])).toEqual([
      ["insert", "/new1"],
      ["update", "/old"],
    ]);
  });

  it("does not delete or finish an existing card while its page is a candidate", () => {
    const plan = planCards({
      maxOpenCards: 1,
      existingOpen: [
        { id: 1, pageUrl: "/a", steps: [stored("shorten-title", "open")] },
        { id: 2, pageUrl: "/b", steps: [stored("shorten-title", "open")] },
      ],
      candidates: ["/a", "/b"].map((pageUrl) => ({
        pageUrl,
        candidate: pageUrl,
        judged: [judged("shorten-title", evaluation(true))],
      })),
    });
    expect(plan.map((entry) => entry.kind)).toEqual(["update", "update"]);
  });

  it("dates a done step no earlier than the day it first appeared", () => {
    const plan = planCards({
      existingOpen: [
        {
          id: 1,
          pageUrl: "/a",
          steps: [
            {
              ...stored("query-in-title", "open"),
              firstSeenDate: "2026-12-09",
            },
            stored("expand-content", "open"),
          ],
        },
      ],
      candidates: [
        {
          pageUrl: "/a",
          candidate: "c",
          judged: [
            judged("query-in-title", evaluation(false, "2026-12-02")),
            judged("expand-content", evaluation(true)),
          ],
        },
      ],
    });
    const entry = plan[0];
    expect(
      entry?.kind === "update" &&
        entry.steps.find((step) => step.key === "query-in-title")?.doneAt,
    ).toBe("2026-12-09");
  });

  describe("retired steps", () => {
    const card = (steps: StoredStep[]) => ({
      id: 1,
      pageUrl: "/a",
      steps,
    });
    const candidate = (...results: JudgedStep[]) => ({
      pageUrl: "/a",
      candidate: "c",
      judged: results,
    });

    it("dates a card by its real steps, not by an open retired one", () => {
      const plan = planCards({
        existingOpen: [
          card([
            stored("fix-inp", "open"),
            stored("expand-content", "done", "2026-12-05"),
          ]),
        ],
        candidates: [
          candidate(judged("expand-content", evaluation(false, "2026-12-05"))),
        ],
      });
      expect(plan).toHaveLength(1);
      expect(plan[0]).toMatchObject({
        kind: "update",
        outcome: { state: "done", doneAt: "2026-12-05" },
      });
    });

    it("deletes a card that holds nothing but a retired step", () => {
      const plan = planCards({
        existingOpen: [card([stored("fix-inp", "open")])],
        candidates: [candidate()],
      });
      expect(plan).toEqual([{ kind: "delete", id: 1, pageUrl: "/a" }]);
    });

    it("keeps that card open when this run adds a real step", () => {
      const plan = planCards({
        existingOpen: [card([stored("fix-inp", "open")])],
        candidates: [candidate(judged("expand-content", evaluation(true)))],
      });
      expect(plan[0]).toMatchObject({
        kind: "update",
        outcome: { state: "open", doneAt: null },
      });
    });

    it("keeps a card with an open real step open", () => {
      const plan = planCards({
        existingOpen: [
          card([stored("fix-inp", "open"), stored("expand-content", "open")]),
        ],
        candidates: [candidate(judged("expand-content", evaluation(true)))],
      });
      expect(plan[0]).toMatchObject({
        kind: "update",
        outcome: { state: "open" },
      });
    });

    it("deletes a card that lost its page when only a retired step was done", () => {
      const plan = planCards({
        existingOpen: [card([stored("fix-inp", "done", "2026-11-01")])],
        candidates: [],
      });
      expect(plan).toEqual([{ kind: "delete", id: 1, pageUrl: "/a" }]);
    });

    it("dates a card that lost its page by its real done steps only", () => {
      const plan = planCards({
        existingOpen: [
          card([
            stored("fix-inp", "done", "2026-12-09"),
            stored("expand-content", "done", "2026-12-02"),
          ]),
        ],
        candidates: [],
      });
      expect(plan[0]).toMatchObject({
        kind: "update",
        outcome: { state: "done", doneAt: "2026-12-02" },
      });
    });
  });
});
