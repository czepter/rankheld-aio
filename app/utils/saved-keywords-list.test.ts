import { describe, expect, it } from "vitest";

import {
  emptyListState,
  filterQuery,
  isFiltered,
  listQuery,
  readListState,
} from "./saved-keywords-list";

describe("saved keyword list state", () => {
  it("leaves the defaults out of the URL", () => {
    expect(listQuery(emptyListState())).toEqual({});
    expect(isFiltered(emptyListState())).toBe(false);
  });

  it("survives the way through the URL", () => {
    const state = {
      ...emptyListState(),
      q: "foto",
      volume: "10:",
      difficulty: "31:60",
      tag: "7",
      sort: "volume" as const,
      dir: "asc" as const,
      page: 3,
      pageSize: 100,
    };
    expect(readListState(listQuery(state))).toEqual(state);
  });

  it("asks for keywords without a tag by name", () => {
    expect(filterQuery({ ...emptyListState(), tag: "none" })).toEqual({
      untagged: "1",
    });
    expect(readListState({ untagged: "1" }).tag).toBe("none");
  });

  it("ignores values it does not know", () => {
    expect(readListState({ sort: "x", page: "-1", pageSize: "7" })).toEqual(
      emptyListState(),
    );
  });
});
