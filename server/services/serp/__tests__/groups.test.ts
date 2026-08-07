import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * listTrackedKeywordGroupDtos already loads groups with their rules via
 * loadTrackedKeywordGroupsWithRules (group-resolve.ts) — it just discarded
 * them when building its DTOs. Task 4 of the sub-project 4 plan stops that:
 * `rules` is now part of TrackedKeywordGroupDto, deliberately excluding
 * `normalizedTerm` (a matching detail, not display copy).
 *
 * loadTrackedKeywordGroupsWithRules is stubbed directly rather than mocking
 * the repositories underneath it — the DB-load half of that function is
 * already covered by group-resolve's own tests and by the
 * index.characterization.itest.ts end-to-end snapshot; this file only needs
 * to pin that groups.ts stops throwing the rules away.
 * resolveTrackedKeywordGroup is left real (not mocked) since it's a pure
 * function and groups.ts's own membership matching depends on it behaving
 * correctly.
 */

const mocks = vi.hoisted(() => ({
  listByProject: vi.fn(),
  loadTrackedKeywordGroupsWithRules: vi.fn(),
  listTrackedKeywordDtos: vi.fn(),
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: mocks.listByProject,
}));
vi.mock("../list", () => ({
  listTrackedKeywordDtos: mocks.listTrackedKeywordDtos,
}));
vi.mock("../group-resolve", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../group-resolve")>();
  return {
    ...actual,
    loadTrackedKeywordGroupsWithRules: mocks.loadTrackedKeywordGroupsWithRules,
  };
});

const { listTrackedKeywordGroupDtos } = await import("../groups");

const PROJECT_ID = 42;

describe("listTrackedKeywordGroupDtos — rules on the DTO", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByProject.mockResolvedValue([]);
    mocks.listTrackedKeywordDtos.mockResolvedValue([]);
  });

  it("exposes each group's rules so a rule-driven group is distinguishable from a hand-curated one", async () => {
    mocks.loadTrackedKeywordGroupsWithRules.mockResolvedValue([
      {
        id: 1,
        cuid: "grp_schuhe",
        name: "Schuhe",
        createdAt: new Date("2026-01-01"),
        rules: [
          { mode: "contains", term: "schuhe", normalizedTerm: "schuhe" },
          { mode: "contains", term: "sneaker", normalizedTerm: "sneaker" },
        ],
      },
    ]);

    const dtos = await listTrackedKeywordGroupDtos(PROJECT_ID, "example.com");

    const group = dtos.find((g) => g.name === "Schuhe");
    expect(group?.rules).toEqual([
      { mode: "contains", term: "schuhe" },
      { mode: "contains", term: "sneaker" },
    ]);
  });

  it("returns an empty rules array for a group with no rules", async () => {
    mocks.loadTrackedKeywordGroupsWithRules.mockResolvedValue([
      {
        id: 2,
        cuid: "grp_manuell",
        name: "Manuell",
        createdAt: new Date("2026-01-02"),
        rules: [],
      },
    ]);

    const dtos = await listTrackedKeywordGroupDtos(PROJECT_ID, "example.com");

    const group = dtos.find((g) => g.name === "Manuell");
    expect(group?.rules).toEqual([]);
  });
});
