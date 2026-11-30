import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createRemoteSearch,
  matchesSearch,
  moveActive,
  moveSection,
  navTargets,
  searchNotice,
  SEARCH_DEBOUNCE_MS,
} from "./global-search";

const read = (path: string) =>
  readFileSync(resolve(import.meta.dirname, path), "utf8");

describe("local entries", () => {
  it("flattens the sidebar and names the group of an item", () => {
    expect(
      navTargets(
        [
          { kind: "link", to: "/p", label: "Übersicht" },
          {
            kind: "group",
            key: "serp",
            title: "SERP Tracking",
            base: "/p/serp",
            items: [{ to: "/p/serp/keywords", label: "Keywords" }],
          },
        ],
        [{ to: "/dashboard", label: "Properties" }, null],
      ),
    ).toEqual([
      { label: "Übersicht", to: "/p" },
      { label: "SERP Tracking › Keywords", to: "/p/serp/keywords" },
      { label: "Properties", to: "/dashboard" },
    ]);
  });

  it("matches without case over any text", () => {
    expect(matchesSearch("SERP", "serp tracking")).toBe(true);
    expect(matchesSearch("example", "Shop", "shop.example")).toBe(true);
    expect(matchesSearch("  ", "anything")).toBe(true);
    expect(matchesSearch("blog", "Shop", "shop.example")).toBe(false);
  });

  it("moves over all options and wraps", () => {
    expect(moveActive(["a", "b", "c"], null, 1)).toBe("b");
    expect(moveActive(["a", "b", "c"], "c", 1)).toBe("a");
    expect(moveActive(["a", "b", "c"], "a", -1)).toBe("c");
    expect(moveActive(["a", "b"], "gone", 1)).toBe("b");
    expect(moveActive([], "a", 1)).toBeNull();
  });
});

describe("switching sections", () => {
  const sections = [["k1", "k2"], ["p1"], ["a1", "a2"]];

  it("goes to the first option of the next or previous one, wrapping", () => {
    expect(moveSection(sections, "k2", 1)).toBe("p1");
    expect(moveSection(sections, "a2", 1)).toBe("k1");
    expect(moveSection(sections, "k1", -1)).toBe("a1");
    expect(moveSection(sections, null, 1)).toBe("p1");
    expect(moveSection([], "k1", 1)).toBeNull();
  });

  it("takes Tab only while there is another section to go to", () => {
    const component = read("../components/app/AppGlobalSearch.vue");
    expect(component).toContain(
      'if (event.key === "Tab" && groups.value.length > 1)',
    );
    expect(component).toContain('v-if="groups.length > 1"');
  });
});

describe("the remote search", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const deferred = () => {
    const calls: Array<{
      term: string;
      resolve: (value: string) => void;
      reject: (error: Error) => void;
    }> = [];
    const fetcher = (term: string) =>
      new Promise<string>((resolveCall, reject) => {
        calls.push({ term, resolve: resolveCall, reject });
      });
    return { calls, fetcher };
  };
  const wait = (ms = SEARCH_DEBOUNCE_MS) => vi.advanceTimersByTimeAsync(ms);

  it("is pending from the keystroke on and asks once after the pause", async () => {
    const { calls, fetcher } = deferred();
    const { state, search } = createRemoteSearch(fetcher);

    search("se");
    expect(state.value.status).toBe("pending");
    await wait(SEARCH_DEBOUNCE_MS - 1);
    search("ser");
    await wait(SEARCH_DEBOUNCE_MS - 1);
    expect(calls).toHaveLength(0);
    await wait(1);

    expect(calls.map((call) => call.term)).toEqual(["ser"]);
  });

  it("does not ask under two characters", async () => {
    const { calls, fetcher } = deferred();
    const { state, search } = createRemoteSearch(fetcher);

    search(" s ");
    await wait();

    expect(calls).toHaveLength(0);
    expect(state.value).toEqual({ status: "idle", data: null });
  });

  it("drops old results at once and ignores a late answer", async () => {
    const { calls, fetcher } = deferred();
    const { state, search } = createRemoteSearch(fetcher);

    search("first");
    await wait();
    search("second");
    expect(state.value).toEqual({ status: "pending", data: null });
    await wait();

    calls[1]!.resolve("second answer");
    await wait(0);
    calls[0]!.resolve("first answer");
    await wait(0);

    expect(state.value).toEqual({ status: "ready", data: "second answer" });

    search("third");
    expect(state.value).toEqual({ status: "pending", data: null });
  });

  it("ignores an answer that arrives after a reset", async () => {
    const { calls, fetcher } = deferred();
    const { state, search, reset } = createRemoteSearch(fetcher);

    search("term");
    await wait();
    reset();
    calls[0]!.resolve("late");
    await wait(0);

    expect(state.value.status).toBe("idle");
  });

  it("reports a failure and asks again for the same term", async () => {
    const { calls, fetcher } = deferred();
    const { state, search } = createRemoteSearch(fetcher);

    search("term");
    await wait();
    calls[0]!.reject(new Error("offline"));
    await wait(0);
    expect(state.value).toEqual({ status: "failed", data: null });

    search("term ");
    await wait();
    expect(calls).toHaveLength(2);
  });

  it("keeps the answer when only a space is added", async () => {
    const { calls, fetcher } = deferred();
    const { state, search } = createRemoteSearch(fetcher);

    search("term");
    await wait();
    calls[0]!.resolve("answer");
    await wait(0);
    search("term ");

    expect(state.value.status).toBe("ready");
  });
});

describe("what the search dialog says", () => {
  const inProject = (
    status: "idle" | "pending" | "ready" | "failed",
    count = 0,
    localCount = 0,
    query = "serp",
  ) =>
    searchNotice({
      inProject: true,
      query,
      localCount,
      remote: { status, count },
      properties: "ready",
    });

  it("never says 'no results' for a running or failed request", () => {
    expect(inProject("pending")).toBe("searching");
    expect(inProject("idle")).toBe("searching");
    expect(inProject("failed")).toBe("failed");
    expect(inProject("failed", 0, 3)).toBe("failed");
  });

  it("says 'no results' only when nothing local matches either", () => {
    expect(inProject("ready")).toBe("noResults");
    expect(inProject("ready", 0, 1)).toBeNull();
    expect(inProject("ready", 2, 0)).toBeNull();
  });

  it("asks for two characters before keywords and pages", () => {
    expect(inProject("idle", 0, 5, "")).toBe("minLength");
    expect(inProject("idle", 0, 0, "s")).toBe("minLength");
  });

  it("shows the state of the properties outside a property", () => {
    const outside = (
      properties: "ready" | "loading" | "failed",
      localCount = 0,
      query = "shop",
    ) =>
      searchNotice({
        inProject: false,
        query,
        localCount,
        remote: { status: "idle", count: 0 },
        properties,
      });

    expect(outside("loading")).toBe("propertiesLoading");
    expect(outside("failed", 2)).toBe("propertiesFailed");
    expect(outside("ready")).toBe("noResults");
    expect(outside("ready", 1)).toBeNull();
    expect(outside("ready", 0, "")).toBeNull();
  });
});

describe("the search component", () => {
  const component = read("../components/app/AppGlobalSearch.vue");

  it("opens with ⌘K and Ctrl+K and gives the focus back to its button", () => {
    expect(component).toContain("(event.metaKey || event.ctrlKey)");
    expect(component).toContain('event.key.toLowerCase() !== "k"');
    expect(component).toContain("event.preventDefault();");
    expect(component).toContain('@close-auto-focus="onCloseAutoFocus"');
    expect(component).toContain("trigger.value?.focus();");
  });

  it("is a combobox over a listbox with an announced active option", () => {
    expect(component).toContain('role="combobox"');
    expect(component).toContain(':aria-activedescendant="activeId"');
    expect(component).toContain('role="listbox"');
    expect(component).toContain('role="option"');
    expect(component).toContain(":aria-selected=");
    for (const key of ["ArrowDown", "ArrowUp", "Enter"]) {
      expect(component).toContain(`"${key}"`);
    }
    expect(component).toContain('role="status"');
  });

  it("closes on a route change and resets on close and project change", () => {
    expect(component).toContain("() => route.fullPath");
    expect(component).toContain("watch(projectId,");
    expect(component).toContain("remote.reset();");
  });

  it("offers adding a keyword inside a property only", () => {
    expect(component).toContain("serp-tracking/keywords?add=1");
    expect(component).toMatch(/const actions = inProject\.value\s*\?/);
    const list = read(
      "../pages/project/[project]/serp-tracking/keywords/index.vue",
    );
    expect(list).toContain(`:default-open="route.query.add === '1'"`);
    expect(list).toContain("add: undefined");
  });

  it("asks the project's endpoint", () => {
    expect(component).toContain(
      "`/api/projects/${encodeURIComponent(projectId.value!)}/search`",
    );
    expect(component).toContain("query: { q: term }");
  });

  it("names every notice in both languages", () => {
    for (const locale of ["de", "en"]) {
      const messages = read(`../../i18n/locales/${locale}.ts`);
      for (const key of [
        "minLength",
        "searching",
        "failed",
        "propertiesLoading",
        "propertiesFailed",
        "noResults",
      ]) {
        expect(messages).toMatch(
          new RegExp(`globalSearch: \\{[\\s\\S]*?${key}:`),
        );
      }
    }
  });
});
