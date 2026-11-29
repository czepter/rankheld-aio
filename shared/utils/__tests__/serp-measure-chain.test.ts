import { describe, expect, it } from "vitest";

import {
  buildChainQueryTag,
  chainQueryIdFromTag,
  decideChainStep,
  isRankheldSerpTag,
  type ChainPositions,
  type ChainQueryStatus,
  type ChainQueryView,
} from "../serp-measure-chain";
import {
  BE_SURE_DEADLINE_MS,
  BE_SURE_GAP_MS,
  BE_SURE_LAST_DISPATCH_MS,
  BE_SURE_MAX_CHAIN_MS,
  BE_SURE_MAX_QUERIES,
  BE_SURE_TICK_MS,
} from "../serp-measure-mode";

const START = new Date("2026-11-10T04:00:00Z");
const minutes = (value: number) => new Date(START.getTime() + value * 60_000);
const DOMAIN = "own.example";

/** A query sent `sentAt` minutes after the start, 20 minutes apart by default. */
function query(
  seq: number,
  status: ChainQueryStatus,
  rank?: number | null,
  sentAt = (seq - 1) * 20,
): ChainQueryView {
  const positions: ChainPositions | null =
    status === "ok" ? { [DOMAIN]: rank ?? null } : null;
  return {
    seq,
    status,
    dispatchedAt: minutes(sentAt),
    positions,
    depthFetched: status === "ok" ? 20 : null,
  };
}

function decide(
  queries: ChainQueryView[],
  at: number,
  overrides: Partial<{ stillBeSure: boolean; domains: string[] }> = {},
) {
  return decideChainStep({
    queries,
    domains: overrides.domains ?? [DOMAIN],
    depth: 20,
    startedAt: START,
    now: minutes(at),
    stillBeSure: overrides.stillBeSure ?? true,
  });
}

const finalized = (outcome: string, stopReason: string, finalSeq: number) => ({
  kind: "finalize",
  outcome,
  stopReason,
  finalSeq,
});

describe("agreement of two queries", () => {
  it.each([
    [5, 6, 1],
    [5, 7, 1],
    [7, 5, 2],
  ])("%i and %i agree, the better position wins", (a, b, finalSeq) => {
    expect(decide([query(1, "ok", a), query(2, "ok", b)], 40)).toEqual(
      finalized("agreed", "completed", finalSeq),
    );
  });

  it("does not agree at a gap of three", () => {
    expect(decide([query(1, "ok", 5), query(2, "ok", 8)], 40).kind).toBe(
      "dispatch",
    );
  });

  it("takes the earlier query on equal positions", () => {
    expect(decide([query(1, "ok", 5), query(2, "ok", 5)], 40)).toEqual(
      finalized("agreed", "completed", 1),
    );
  });

  it("counts a missing domain as depth + 1", () => {
    expect(decide([query(1, "ok", 20), query(2, "ok", null)], 40)).toEqual(
      finalized("agreed", "completed", 1),
    );
  });

  it("treats two misses as agreement", () => {
    expect(decide([query(1, "ok", null), query(2, "ok", null)], 40)).toEqual(
      finalized("agreed", "completed", 1),
    );
  });
});

describe("third query", () => {
  const three = (a: number | null, b: number | null, c: number | null) => [
    query(1, "ok", a),
    query(2, "ok", b),
    query(3, "ok", c),
  ];

  it("5, 11, 5 ends on 5 through the agreeing pair", () => {
    expect(decide(three(5, 11, 5), 70)).toEqual(
      finalized("agreed", "completed", 1),
    );
  });

  it("5, 11, 7 ends on 5, the better of the pair 5 and 7", () => {
    expect(decide(three(5, 11, 7), 70)).toEqual(
      finalized("agreed", "completed", 1),
    );
  });

  it("5, 11, 20 ends on the median 11", () => {
    expect(decide(three(5, 11, 20), 70)).toEqual(
      finalized("median", "completed", 2),
    );
  });

  it("5, miss, 12 ends on the median 12", () => {
    expect(decide(three(5, null, 12), 70)).toEqual(
      finalized("median", "completed", 3),
    );
  });

  it("5, miss, 5 ends on 5", () => {
    expect(decide(three(5, null, 5), 70)).toEqual(
      finalized("agreed", "completed", 1),
    );
  });

  it("5, miss, miss ends on the agreed miss", () => {
    expect(decide(three(5, null, null), 70)).toEqual(
      finalized("agreed", "completed", 2),
    );
  });

  it("uses the median rule when two pairs tie", () => {
    expect(decide(three(5, 6, 7), 70)).toEqual(
      finalized("agreed", "completed", 2),
    );
  });

  it("the pair with the smallest gap wins", () => {
    expect(decide(three(5, 7, 8), 70)).toEqual(
      finalized("agreed", "completed", 2),
    );
  });
});

describe("agreement over several domains", () => {
  const OTHER = "other.example";
  const multi = (
    seq: number,
    own: number | null,
    other: number | null,
  ): ChainQueryView => ({
    ...query(seq, "ok", own),
    positions: { [DOMAIN]: own, [OTHER]: other },
  });
  const domains = [DOMAIN, OTHER];

  it("requires every domain to stay within the tolerance", () => {
    expect(
      decide([multi(1, 5, 10), multi(2, 5, 20)], 40, { domains }).kind,
    ).toBe("dispatch");
  });

  it("picks the query with the smaller position sum", () => {
    expect(decide([multi(1, 6, 10), multi(2, 5, 9)], 40, { domains })).toEqual(
      finalized("agreed", "completed", 2),
    );
  });

  it("the median pick is a query that really happened", () => {
    expect(
      decide([multi(1, 1, 30), multi(2, 10, 10), multi(3, 30, 1)], 70, {
        domains,
      }),
    ).toEqual(finalized("median", "completed", 2));
  });

  it("ignores a domain that a query did not record", () => {
    const withoutOther: ChainQueryView = {
      ...query(1, "ok", 5),
      positions: { [DOMAIN]: 5 },
    };
    expect(decide([withoutOther, multi(2, 6, 12)], 40, { domains })).toEqual(
      finalized("agreed", "completed", 1),
    );
  });
});

describe("state machine rules", () => {
  it("rule 5: sends query 2 after the gap even while query 1 is open", () => {
    expect(decide([query(1, "pending")], 20)).toEqual({
      kind: "dispatch",
      seq: 2,
      nextCheckAt: minutes(40),
    });
  });

  it("waits for the gap before sending query 2", () => {
    expect(decide([query(1, "ok", 5)], 10)).toEqual({
      kind: "wait",
      nextCheckAt: minutes(20),
    });
  });

  it("rule 7: keeps collecting when query 2 disagrees before the gap", () => {
    expect(decide([query(1, "ok", 5), query(2, "ok", 15)], 30)).toEqual({
      kind: "wait",
      nextCheckAt: minutes(40),
    });
  });

  it("rule 8: sends query 3 when both results differ", () => {
    expect(decide([query(1, "ok", 5), query(2, "ok", 15)], 40)).toEqual({
      kind: "dispatch",
      seq: 3,
      nextCheckAt: minutes(45),
    });
  });

  it("rule 8: sends query 3 when one query is unusable and one still open", () => {
    expect(decide([query(1, "failed"), query(2, "pending")], 40).kind).toBe(
      "dispatch",
    );
    expect(decide([query(1, "partial"), query(2, "pending")], 40).kind).toBe(
      "dispatch",
    );
  });

  it("rule 9: polls when one query is open and none is unusable", () => {
    expect(decide([query(1, "ok", 5), query(2, "pending")], 40)).toEqual({
      kind: "wait",
      nextCheckAt: minutes(45),
    });
  });

  it("rule 12: ends on what is left when all three are in", () => {
    expect(
      decide([query(1, "ok", 5), query(2, "failed"), query(3, "ok", 15)], 70),
    ).toEqual(finalized("unresolved", "budget", 1));
    expect(
      decide([query(1, "failed"), query(2, "empty"), query(3, "ok", 15)], 70),
    ).toEqual(finalized("single", "budget", 3));
  });

  it("rule 12: a partial is only used without any ok query", () => {
    const partial = (seq: number, depthFetched: number): ChainQueryView => ({
      ...query(seq, "partial"),
      depthFetched,
    });
    expect(
      decide([partial(1, 10), partial(2, 14), query(3, "failed")], 70),
    ).toEqual(finalized("degraded", "budget", 2));
  });

  it("rule 12: nothing usable ends without a final query", () => {
    expect(
      decide([query(1, "failed"), query(2, "failed"), query(3, "empty")], 70),
    ).toEqual({
      kind: "finalize",
      outcome: "no_result",
      stopReason: "budget",
      finalSeq: null,
    });
  });

  it("rule 13: closes at the deadline with an open query", () => {
    expect(
      decide(
        [query(1, "ok", 5), query(2, "ok", 15), query(3, "pending", null, 60)],
        BE_SURE_DEADLINE_MS / 60_000,
      ),
    ).toEqual(finalized("unresolved", "deadline", 1));
  });

  it("rule 13: one result at the deadline is single", () => {
    expect(
      decide(
        [query(1, "pending"), query(2, "ok", 9)],
        BE_SURE_DEADLINE_MS / 60_000,
      ),
    ).toEqual(finalized("single", "deadline", 2));
  });

  it("rule 14: finishes with an ok query once the mode is gone", () => {
    expect(decide([query(1, "ok", 5)], 25, { stillBeSure: false })).toEqual(
      finalized("single", "mode_changed", 1),
    );
  });

  it("rule 14: sends nothing more without an ok query", () => {
    expect(decide([query(1, "pending")], 25, { stillBeSure: false })).toEqual({
      kind: "wait",
      nextCheckAt: minutes(30),
    });
    expect(
      decide([query(1, "failed")], BE_SURE_DEADLINE_MS / 60_000, {
        stillBeSure: false,
      }),
    ).toMatchObject({ kind: "finalize", stopReason: "deadline" });
  });

  it("an agreeing pair still counts after the mode changed", () => {
    expect(
      decide([query(1, "ok", 5), query(2, "ok", 6)], 30, {
        stillBeSure: false,
      }),
    ).toEqual(finalized("agreed", "completed", 1));
  });
});

describe("sending limits", () => {
  it("sends nothing after the last dispatch time", () => {
    const at = BE_SURE_LAST_DISPATCH_MS / 60_000;
    expect(decide([query(1, "ok", 5), query(2, "ok", 15)], at)).toEqual(
      finalized("unresolved", "deadline", 1),
    );
    expect(
      decide([query(1, "ok", 5), query(2, "pending", null, 70)], at).kind,
    ).toBe("wait");
  });

  it("never asks for a fourth query", () => {
    const decision = decide(
      [query(1, "ok", 5), query(2, "failed"), query(3, "pending")],
      70,
    );
    expect(decision.kind).toBe("wait");
  });

  it("caps the next check at the deadline", () => {
    const at = BE_SURE_DEADLINE_MS / 60_000 - 1;
    expect(
      decide(
        [query(1, "pending"), query(2, "pending"), query(3, "pending")],
        at,
      ),
    ).toEqual({
      kind: "wait",
      nextCheckAt: new Date(START.getTime() + BE_SURE_DEADLINE_MS),
    });
  });
});

describe("whole chains under a stepped clock", () => {
  /** Walks the tick; `arrive` says which queries have a result at a minute. */
  function run(arrive: (seq: number, minute: number) => ChainQueryView | null) {
    const queries: ChainQueryView[] = [query(1, "pending", null, 0)];
    let dispatched = 1;
    for (
      let at = 0;
      at <= BE_SURE_MAX_CHAIN_MS / 60_000 + 1;
      at += BE_SURE_TICK_MS / 60_000
    ) {
      for (const [index, entry] of queries.entries()) {
        if (entry.status !== "pending") continue;
        const landed = arrive(entry.seq, at);
        if (landed) queries[index] = landed;
      }
      const decision = decide(queries, at);
      if (decision.kind === "finalize") return { at, decision, dispatched };
      if (decision.kind === "dispatch") {
        queries.push(query(decision.seq, "pending", null, at));
        dispatched += 1;
      }
    }
    throw new Error("chain never finished");
  }

  it("ends inside two hours when nothing ever arrives", () => {
    const { at, decision, dispatched } = run(() => null);
    expect(at).toBeLessThanOrEqual(BE_SURE_MAX_CHAIN_MS / 60_000);
    expect(decision).toMatchObject({
      outcome: "no_result",
      stopReason: "deadline",
    });
    expect(dispatched).toBeLessThanOrEqual(BE_SURE_MAX_QUERIES);
  });

  it("never sends more than three queries when every answer differs", () => {
    const ranks = [3, 9, 15];
    const { dispatched, decision } = run((seq, minute) => {
      if (minute < (seq - 1) * 25 + 5) return null;
      return query(seq, "ok", ranks[seq - 1], (seq - 1) * 25);
    });
    expect(dispatched).toBe(3);
    expect(decision).toEqual(finalized("median", "completed", 2));
  });

  it("ends after two queries when they agree", () => {
    const { at, dispatched } = run((seq, minute) => {
      if (seq === 1) return minute >= 5 ? query(1, "ok", 4) : null;
      return minute >= 25 ? query(2, "ok", 4) : null;
    });
    expect(dispatched).toBe(2);
    expect(at).toBeGreaterThanOrEqual(BE_SURE_GAP_MS / 60_000);
  });
});

describe("chain query tag", () => {
  it("round-trips the query id", () => {
    expect(chainQueryIdFromTag(buildChainQueryTag("cuid", 42, 7))).toBe(7);
  });

  it("keeps the unit id in the second segment", () => {
    expect(buildChainQueryTag("cuid", 42, 7).split(":")[1]).toBe("42");
  });

  it("is null for a tag of the single-query path", () => {
    expect(chainQueryIdFromTag("cuid:42")).toBeNull();
    expect(chainQueryIdFromTag("")).toBeNull();
  });
});

describe("isRankheldSerpTag", () => {
  it.each(["abc:12", "abc:12:mq3", "run-abc:42"])("accepts %j", (tag) => {
    expect(isRankheldSerpTag(tag)).toBe(true);
  });

  it.each([
    "x|DE|2026-11-29",
    "",
    "abc:",
    ":12",
    "abc",
    "abc:x",
    "a|b:12",
    "a:b:12",
    "abc:12:mq",
    "abc:12:foo",
    "abc:12\n",
  ])("rejects %j", (tag) => {
    expect(isRankheldSerpTag(tag)).toBe(false);
  });

  it("accepts the tag a chain query is posted with", () => {
    expect(isRankheldSerpTag(buildChainQueryTag("run", 42, 7))).toBe(true);
  });
});
