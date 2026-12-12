import { describe, expect, it } from "vitest";
import { nextGroupMemberSort, sortGroupMembers } from "./group-member-sort";

const row = (
  name: string,
  clicks: number,
  position: number | null,
  change: number | null = null,
) => ({
  name,
  clicks,
  impressions: clicks * 10,
  ctr: clicks,
  position,
  change,
});

describe("nextGroupMemberSort", () => {
  it("starts names and positions ascending, counts descending", () => {
    const base = { key: "clicks", dir: "desc" } as const;
    expect(nextGroupMemberSort(base, "name").dir).toBe("asc");
    expect(nextGroupMemberSort(base, "position").dir).toBe("asc");
    expect(nextGroupMemberSort(base, "impressions").dir).toBe("desc");
  });

  it("flips the direction on the same column", () => {
    expect(
      nextGroupMemberSort({ key: "clicks", dir: "desc" }, "clicks"),
    ).toEqual({ key: "clicks", dir: "asc" });
  });
});

describe("sortGroupMembers", () => {
  const rows = [row("b", 1, 5), row("A", 3, null), row("c", 2, 2)];

  it("orders names without regard to case", () => {
    expect(
      sortGroupMembers(rows, { key: "name", dir: "asc" }).map((r) => r.name),
    ).toEqual(["A", "b", "c"]);
  });

  it("orders numbers in both directions", () => {
    expect(
      sortGroupMembers(rows, { key: "clicks", dir: "desc" }).map((r) => r.name),
    ).toEqual(["A", "c", "b"]);
    expect(
      sortGroupMembers(rows, { key: "clicks", dir: "asc" }).map((r) => r.name),
    ).toEqual(["b", "c", "A"]);
  });

  it("keeps a missing position last in both directions", () => {
    for (const dir of ["asc", "desc"] as const) {
      expect(
        sortGroupMembers(rows, { key: "position", dir }).at(-1)?.name,
      ).toBe("A");
    }
  });

  it("keeps the incoming order for ties", () => {
    const ties = [row("x", 1, 1), row("y", 1, 1), row("z", 1, 1)];
    expect(
      sortGroupMembers(ties, { key: "clicks", dir: "desc" }).map((r) => r.name),
    ).toEqual(["x", "y", "z"]);
  });
});
