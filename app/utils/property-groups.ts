/**
 * The property switcher's list, by owner: the caller's own properties first,
 * then one group per person who shares with them.
 */
import type { ProjectSummary } from "~/composables/useProjectData";
import { displayDomain } from "~/utils/prototype-format";

export type PropertyGroup = {
  key: string;
  /** `all` is the single list, while there is nobody to tell apart. */
  kind: "all" | "own" | "shared";
  /** Of a shared group; empty where the account has no name. */
  ownerName: string;
  projects: ProjectSummary[];
};

const compare = (a: string, b: string) => a.localeCompare(b, "de");

const byDomain = (a: ProjectSummary, b: ProjectSummary) =>
  compare(displayDomain(a.domain), displayDomain(b.domain)) ||
  compare(a.id, b.id);

/**
 * Groups only when the list names the caller's roles and at least one property
 * belongs to somebody else. Otherwise it is one list, the current property
 * first.
 */
export function propertyGroups(
  projects: readonly ProjectSummary[],
  currentId: string | null | undefined,
): PropertyGroup[] {
  const grouped =
    projects.every((project) => project.role) &&
    projects.some((project) => project.role !== "owner");

  if (!grouped) {
    const isCurrent = (project: ProjectSummary) => project.id === currentId;
    return [
      {
        key: "all",
        kind: "all",
        ownerName: "",
        projects: [
          ...projects.filter(isCurrent),
          ...projects.filter((project) => !isCurrent(project)),
        ],
      },
    ];
  }

  const own: ProjectSummary[] = [];
  const shared = new Map<string, PropertyGroup>();
  for (const project of [...projects].sort(byDomain)) {
    if (project.role === "owner") {
      own.push(project);
      continue;
    }
    /* By key, never by name: two people can be called the same. */
    const key = project.ownerKey ?? project.id;
    const group = shared.get(key) ?? {
      key,
      kind: "shared",
      ownerName: project.ownerName?.trim() ?? "",
      projects: [],
    };
    group.projects.push(project);
    shared.set(key, group);
  }

  /* By name, unnamed last. Namesakes keep the order of their first domain,
     which the groups were created in. */
  const others = [...shared.values()].sort(
    (a, b) =>
      Number(!a.ownerName) - Number(!b.ownerName) ||
      compare(a.ownerName, b.ownerName),
  );

  return own.length
    ? [{ key: "own", kind: "own", ownerName: "", projects: own }, ...others]
    : others;
}
