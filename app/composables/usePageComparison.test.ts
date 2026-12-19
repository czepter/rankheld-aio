/* The comparison page's data: the list, `?analysis=`, polling with back-off,
   and everything that must stop it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { mount } from "../test/mount";
import type {
  PageComparisonDto,
  PageComparisonListItemDto,
} from "../../shared/types/page-comparison";
import {
  POLL_FAILURES,
  POLL_MAX_MS,
  POLL_START_MS,
  usePageComparison,
} from "./usePageComparison";

const item = (id: string): PageComparisonListItemDto => ({
  id,
  createdAt: "2026-12-10T08:00:00.000Z",
  finishedAt: null,
  status: "done",
  scoreVersion: 1,
  pages: [],
});

const page = (slot: number, status: string, lighthouseRunsDone = 0) => ({
  id: `p${slot}`,
  slot,
  role: slot === 0 ? "own" : "rival",
  status,
  lighthouseRunsDone,
  lighthouseRunsTotal: 3,
});

function dto(
  id: string,
  status: PageComparisonDto["status"],
  extra: Partial<PageComparisonDto> & { runs?: number; finished?: number } = {},
): PageComparisonDto {
  const { runs = 0, finished = 0, ...rest } = extra;
  return {
    id,
    status,
    trackedKeywordId: "kw1",
    createdAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    progress: { total: 2, finished },
    pages: [page(0, "lighthouse", runs), page(1, "queued")],
    derived: {
      terms: { words: [], pairs: [], totalTerms: { words: 0, pairs: 0 } },
    },
    ...rest,
  } as unknown as PageComparisonDto;
}

type World = {
  items: string[];
  answers: Record<string, () => PageComparisonDto | Promise<never>>;
};

function setup(world: World, query: Record<string, string> = {}) {
  const route = vue.reactive({ path: "/p/x", query: { ...query } });
  const calls: string[] = [];
  const $fetch = vi.fn(async (url: string) => {
    calls.push(url);
    if (url.includes("/tracked-keywords/")) {
      return { items: world.items.map(item), nextBefore: null };
    }
    if (url.endsWith("/positions")) return { weeks: [], series: [] };
    const id = /page-comparisons\/([^/?]+)/.exec(url)![1]!;
    return world.answers[id]!();
  });
  const navigateTo = vi.fn(
    async (target: { query: Record<string, string> }) => {
      route.query = target.query;
    },
  );
  vi.stubGlobal("$fetch", $fetch);
  vi.stubGlobal("useRoute", () => route);
  vi.stubGlobal("navigateTo", navigateTo);
  vi.stubGlobal("useRequestHeaders", () => ({}));

  let composable!: ReturnType<typeof usePageComparison>;
  let app!: { unmount: () => void };
  mount(
    vue.defineComponent({
      setup() {
        composable = usePageComparison("proj", "kw1");
        return () => null;
      },
    }),
    () => ({}),
    (instance) => {
      app = instance;
    },
  );
  const polls = (id: string) =>
    calls.filter((url) => url.endsWith(`/page-comparisons/${id}`)).length;
  return { composable, route, calls, polls, navigateTo, unmount: app.unmount };
}

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", {
    hidden: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("usePageComparison list and selection", () => {
  it("is empty when the keyword has no analysis", async () => {
    const { composable } = setup({ items: [], answers: {} });
    await tick(0);
    expect(composable.listState.value).toBe("ready");
    expect(composable.state.value).toBe("empty");
    expect(composable.selectedId.value).toBeNull();
  });

  it("shows the newest analysis unless ?analysis= names another", async () => {
    const answers = {
      a: () => dto("a", "done"),
      b: () => dto("b", "partial"),
    };
    const first = setup({ items: ["a", "b"], answers });
    await tick(0);
    expect(first.composable.selectedId.value).toBe("a");
    expect(first.composable.isLatest.value).toBe(true);
    expect(first.composable.state.value).toBe("ready");

    const second = setup({ items: ["a", "b"], answers }, { analysis: "b" });
    await tick(0);
    expect(second.composable.selectedId.value).toBe("b");
    expect(second.composable.isLatest.value).toBe(false);
    expect(second.composable.comparison.value?.id).toBe("b");
  });

  it("writes ?analysis= for an older analysis and drops it for the newest", async () => {
    const world = {
      items: ["a", "b"],
      answers: { a: () => dto("a", "done"), b: () => dto("b", "done") },
    };
    const { composable, route, navigateTo } = setup(world);
    await tick(0);

    await composable.select("b");
    expect(route.query).toEqual({ analysis: "b" });
    expect(composable.comparison.value?.id).toBe("b");

    await composable.select("a");
    expect(route.query).toEqual({});
    expect(composable.comparison.value?.id).toBe("a");

    await composable.select(null);
    expect(navigateTo).toHaveBeenCalledTimes(3);
  });

  it("reads the failed and the failed-request states", async () => {
    const failed = setup({
      items: ["a"],
      answers: { a: () => dto("a", "failed") },
    });
    await tick(0);
    expect(failed.composable.state.value).toBe("failed");

    const broken = setup({
      items: ["a"],
      answers: { a: () => Promise.reject(new Error("down")) as never },
    });
    await tick(0);
    expect(broken.composable.state.value).toBe("error");
  });

  it("fetches the positions once per selected analysis", async () => {
    const { composable, calls } = setup({
      items: ["a"],
      answers: { a: () => dto("a", "done") },
    });
    await tick(0);
    expect(composable.positionsState.value).toBe("ready");
    await composable.reload();
    expect(calls.filter((url) => url.endsWith("/positions"))).toHaveLength(1);
  });

  it("drops the positions of the analysis that was shown before", async () => {
    const { composable } = setup({
      items: ["a", "b"],
      answers: { a: () => dto("a", "done"), b: () => dto("b", "done") },
    });
    await tick(0);
    expect(composable.positions.value).not.toBeNull();
    const fetchMock = (
      globalThis as unknown as { $fetch: ReturnType<typeof vi.fn> }
    ).$fetch;
    const base = fetchMock.getMockImplementation()! as (url: string) => unknown;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/positions")) throw new Error("offline");
      return base(url);
    });
    await composable.select("b");
    await tick(0);
    expect(composable.positionsState.value).toBe("failed");
    expect(composable.positions.value).toBeNull();
  });

  it("replaces the term rows with the full list", async () => {
    const full = dto("a", "done");
    full.derived.terms.words = [
      {
        term: "alle",
        counts: [1],
        per1000: [1],
        belowCutoff: [false],
        missingForOwn: false,
      },
    ];
    let answer = dto("a", "done");
    const { composable, calls } = setup({
      items: ["a"],
      answers: {
        a: () => {
          const next = answer;
          answer = full;
          return next;
        },
      },
    });
    await tick(0);
    await composable.loadAllTerms();
    expect(calls.at(-1)).toContain("?terms=all");
    expect(composable.comparison.value?.derived.terms.words).toHaveLength(1);
  });
});

describe("usePageComparison polling", () => {
  it("asks every 2,5 s first, then less often while nothing changes", async () => {
    const { composable, polls } = setup({
      items: ["a"],
      answers: { a: () => dto("a", "running") },
    });
    await tick(0);
    expect(composable.state.value).toBe("running");
    expect(composable.polling.value).toBe(true);
    expect(polls("a")).toBe(1);

    await tick(POLL_START_MS - 1);
    expect(polls("a")).toBe(1);
    await tick(1);
    expect(polls("a")).toBe(2);

    /* 2500 x 1.5 = 3750 */
    await tick(3749);
    expect(polls("a")).toBe(2);
    await tick(1);
    expect(polls("a")).toBe(3);

    /* 3750 x 1.5 = 5625 */
    await tick(5624);
    expect(polls("a")).toBe(3);
    await tick(1);
    expect(polls("a")).toBe(4);

    /* never above the ceiling */
    await tick(8438);
    await tick(POLL_MAX_MS);
    const before = polls("a");
    await tick(POLL_MAX_MS);
    expect(polls("a")).toBe(before + 1);
  });

  it("starts at 2,5 s again when a page moved on", async () => {
    let runs = 0;
    const { polls } = setup({
      items: ["a"],
      answers: { a: () => dto("a", "running", { runs }) },
    });
    await tick(0);
    await tick(POLL_START_MS);
    await tick(3750);
    expect(polls("a")).toBe(3);

    runs = 1;
    await tick(5625);
    expect(polls("a")).toBe(4);
    /* the answer changed: the next wait is short again */
    await tick(POLL_START_MS);
    expect(polls("a")).toBe(5);
  });

  it("stops when the run is over and lists the analyses again", async () => {
    let status: PageComparisonDto["status"] = "running";
    const { composable, polls, calls } = setup({
      items: ["a"],
      answers: { a: () => dto("a", status) },
    });
    await tick(0);
    status = "done";
    await tick(POLL_START_MS);
    expect(composable.state.value).toBe("ready");
    expect(composable.polling.value).toBe(false);
    const asked = polls("a");
    await tick(60_000);
    expect(polls("a")).toBe(asked);
    expect(
      calls.filter((url) => url.includes("/tracked-keywords/")).length,
    ).toBeGreaterThan(1);
  });

  it("pauses in a hidden tab and asks at once when it is shown again", async () => {
    const { polls } = setup({
      items: ["a"],
      answers: { a: () => dto("a", "running") },
    });
    const doc = document as unknown as {
      hidden: boolean;
      addEventListener: ReturnType<typeof vi.fn>;
    };
    await tick(0);
    doc.hidden = true;
    await tick(POLL_START_MS);
    const waiting = polls("a");
    await tick(POLL_START_MS);
    await tick(60_000);
    /* the one ask that was already waiting may still land, nothing after it */
    expect(polls("a")).toBeLessThanOrEqual(waiting + 1);

    const frozen = polls("a");
    await tick(60_000);
    expect(polls("a")).toBe(frozen);

    doc.hidden = false;
    const onVisible = doc.addEventListener.mock.calls.find(
      ([name]) => name === "visibilitychange",
    )![1] as () => void;
    onVisible();
    await tick(0);
    expect(polls("a")).toBe(frozen + 1);
  });

  it("stops on unmount", async () => {
    const { polls, unmount } = setup({
      items: ["a"],
      answers: { a: () => dto("a", "running") },
    });
    await tick(0);
    unmount();
    const asked = polls("a");
    await tick(60_000);
    expect(polls("a")).toBe(asked);
  });

  it("gives up after five failed asks in a row", async () => {
    let fail = false;
    const { composable, polls } = setup({
      items: ["a"],
      answers: {
        a: () =>
          fail
            ? (Promise.reject(new Error("x")) as never)
            : dto("a", "running"),
      },
    });
    await tick(0);
    fail = true;
    await tick(10_000 * (POLL_FAILURES + 2));
    expect(composable.pollFailed.value).toBe(true);
    expect(composable.state.value).toBe("error");
    expect(polls("a")).toBe(1 + POLL_FAILURES);
    await tick(60_000);
    expect(polls("a")).toBe(1 + POLL_FAILURES);
  });

  it("does not poll a run older than the deadline plus two minutes", async () => {
    const old = new Date(Date.now() - (30 + 2) * 60_000 - 1000).toISOString();
    const { composable, polls } = setup({
      items: ["a"],
      answers: { a: () => dto("a", "running", { startedAt: old }) },
    });
    await tick(0);
    expect(composable.pollFailed.value).toBe(true);
    expect(composable.state.value).toBe("error");
    await tick(60_000);
    expect(polls("a")).toBe(1);
  });

  it("drops an ?analysis= that is gone and shows the newest instead", async () => {
    const gone = Object.assign(new Error("not found"), { statusCode: 404 });
    const { composable, route } = setup(
      {
        items: ["a"],
        answers: {
          a: () => dto("a", "done"),
          zzz: () => Promise.reject(gone) as never,
        },
      },
      { analysis: "zzz" },
    );
    await tick(0);
    await tick(0);
    expect(route.query.analysis).toBeUndefined();
    expect(composable.state.value).toBe("ready");
    expect(composable.comparison.value?.id).toBe("a");
  });

  it("drops an ?analysis= that belongs to another keyword", async () => {
    const { composable, route } = setup(
      {
        items: ["a"],
        answers: {
          a: () => dto("a", "done"),
          other: () => dto("other", "done", { trackedKeywordId: "kw2" }),
        },
      },
      { analysis: "other" },
    );
    await tick(0);
    await tick(0);
    expect(route.query.analysis).toBeUndefined();
    expect(composable.comparison.value?.id).toBe("a");
  });

  it("keeps a failed load of the newest analysis as an error", async () => {
    const gone = Object.assign(new Error("not found"), { statusCode: 404 });
    const { composable } = setup({
      items: ["a"],
      answers: { a: () => Promise.reject(gone) as never },
    });
    await tick(0);
    expect(composable.state.value).toBe("error");
  });

  it("asks for the full word list again when it was loaded before a reload", async () => {
    const { composable, calls } = setup({
      items: ["a"],
      answers: { a: () => dto("a", "done") },
    });
    await tick(0);
    await composable.loadAllTerms();
    await composable.reload();
    expect(calls.filter((url) => url.endsWith("?terms=all"))).toHaveLength(2);
  });

  it("keeps polling a queued run that has not started", async () => {
    const old = new Date(Date.now() - 40 * 60_000).toISOString();
    const { composable, polls } = setup({
      items: ["a"],
      answers: {
        a: () => dto("a", "running", { startedAt: null, createdAt: old }),
      },
    });
    await tick(0);
    expect(composable.pollFailed.value).toBe(false);
    expect(composable.state.value).toBe("running");
    await tick(10_000);
    expect(polls("a")).toBeGreaterThan(1);
  });

  it("gives up on a queued run after the server's queue limit", async () => {
    const old = new Date(Date.now() - 6 * 60 * 60_000 - 1000).toISOString();
    const { composable } = setup({
      items: ["a"],
      answers: {
        a: () => dto("a", "running", { startedAt: null, createdAt: old }),
      },
    });
    await tick(0);
    expect(composable.pollFailed.value).toBe(true);
  });

  it("settles after a reload once the deadline problem is gone", async () => {
    let status: PageComparisonDto["status"] = "running";
    const old = new Date(Date.now() - 60 * 60_000).toISOString();
    const { composable } = setup({
      items: ["a"],
      answers: {
        a: () =>
          dto("a", status, { startedAt: status === "running" ? old : null }),
      },
    });
    await tick(0);
    expect(composable.pollFailed.value).toBe(true);
    status = "failed";
    await composable.reload();
    await tick(0);
    expect(composable.pollFailed.value).toBe(false);
    expect(composable.state.value).toBe("failed");
  });
});
