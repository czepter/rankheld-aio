/**
 * The property switcher's list, by owner: the caller's own properties first,
 * then one group per person who shares with them.
 */
import type { ProjectSummary } from "~/composables/useProjectData";
import type { ProjectRole } from "~~/shared/utils/project-capabilities";
import { displayDomain } from "~/utils/prototype-format";

export type PropertyGroup = {
  key: string;
  /**
   * `all` is the single list, while there is nobody to tell apart; `team` the
   * single list of a chosen team.
   */
  kind: "all" | "own" | "shared" | "team";
  /** Of a shared group; empty where the account has no name. */
  ownerName: string;
  /**
   * The role in every property of a shared or team group, said once in its
   * heading. Null where they differ: then each row says its own.
   */
  role: ProjectRole | null;
  projects: ProjectSummary[];
};

const compare = (a: string, b: string) => a.localeCompare(b, "de");

const byDomain = (a: ProjectSummary, b: ProjectSummary) =>
  compare(displayDomain(a.domain), displayDomain(b.domain)) ||
  compare(a.id, b.id);

const commonRole = (
  projects: readonly ProjectSummary[],
): ProjectRole | null => {
  const first = projects[0]?.role ?? null;
  return projects.every((project) => project.role === first) ? first : null;
};

/**
 * Groups only when the list names the caller's roles and at least one property
 * belongs to somebody else. Otherwise it is one list, the current property
 * first. With `team`, the list is that team's and stays one.
 */
export function propertyGroups(
  projects: readonly ProjectSummary[],
  currentId: string | null | undefined,
  team = false,
): PropertyGroup[] {
  const isCurrent = (project: ProjectSummary) => project.id === currentId;
  const currentFirst = [
    ...projects.filter(isCurrent),
    ...projects.filter((project) => !isCurrent(project)),
  ];
  if (team) {
    return [
      {
        key: "team",
        kind: "team",
        ownerName: "",
        role: commonRole(currentFirst),
        projects: currentFirst,
      },
    ];
  }

  const grouped =
    projects.every((project) => project.role) &&
    projects.some((project) => project.role !== "owner");

  if (!grouped) {
    return [
      {
        key: "all",
        kind: "all",
        ownerName: "",
        role: null,
        projects: currentFirst,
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
      role: null,
      projects: [],
    };
    group.projects.push(project);
    shared.set(key, group);
  }

  for (const group of shared.values()) group.role = commonRole(group.projects);

  /* By name, unnamed last. Namesakes keep the order of their first domain,
     which the groups were created in. */
  const others = [...shared.values()].sort(
    (a, b) =>
      Number(!a.ownerName) - Number(!b.ownerName) ||
      compare(a.ownerName, b.ownerName),
  );

  return own.length
    ? [
        {
          key: "own",
          kind: "own",
          ownerName: "",
          role: null,
          projects: own,
        },
        ...others,
      ]
    : others;
}
