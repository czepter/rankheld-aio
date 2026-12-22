import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "~/composables/useProjectData";
import { propertyGroups } from "./property-groups";

const project = (
  id: string,
  extra: Partial<ProjectSummary> = {},
): ProjectSummary => ({
  id,
  name: id,
  domain: `https://${id}.de/`,
  clicks: 0,
  impressions: 0,
  avgPosition: 0,
  avgCtr: 0,
  verifiedAt: "2026-01-01",
  ...extra,
});

const own = (id: string) =>
  project(id, { role: "owner", ownerName: "Ich", ownerKey: "owner-1" });

const shared = (
  id: string,
  ownerName: string,
  ownerKey: string,
  role: "editor" | "viewer" = "viewer",
) => project(id, { role, ownerName, ownerKey });

const outline = (projects: ProjectSummary[], current = "") =>
  propertyGroups(projects, current).map((group) => [
    group.kind,
    group.ownerName,
    group.projects.map((entry) => entry.id),
  ]);

describe("propertyGroups", () => {
  it("lists own properties first, then each owner by name", () => {
    const list = [
      shared("z", "Zoe", "owner-2"),
      own("b"),
      shared("d", "Anna", "owner-3", "editor"),
      own("a"),
      shared("c", "Anna", "owner-3"),
    ];
    const expected = [
      ["own", "", ["a", "b"]],
      ["shared", "Anna", ["c", "d"]],
      ["shared", "Zoe", ["z"]],
    ];

    expect(outline(list)).toEqual(expected);
    expect(outline([...list].reverse())).toEqual(expected);
  });

  it("keeps one list without roles, the current property first", () => {
    expect(outline([project("b"), project("a"), project("c")], "a")).toEqual([
      ["all", "", ["a", "b", "c"]],
    ]);
  });

  it("keeps one list while every property is the caller's own", () => {
    expect(outline([own("b"), own("a")])).toEqual([["all", "", ["b", "a"]]]);
  });

  it("never merges two owners of the same name", () => {
    const list = [
      shared("b", "Alex", "owner-1"),
      shared("a", "Alex", "owner-2"),
    ];
    const expected = [
      ["shared", "Alex", ["a"]],
      ["shared", "Alex", ["b"]],
    ];

    expect(outline(list)).toEqual(expected);
    expect(outline([...list].reverse())).toEqual(expected);
  });

  it("puts an owner without a name last and leaves out an empty own group", () => {
    expect(
      outline([shared("a", " ", "owner-1"), shared("b", "Ida", "owner-2")]),
    ).toEqual([
      ["shared", "Ida", ["b"]],
      ["shared", "", ["a"]],
    ]);
  });
});
