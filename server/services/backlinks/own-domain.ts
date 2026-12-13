import type { ProjectRow } from "#server/repositories/project.repo";
import { comparableDomain } from "#server/workers/lib/serp/dataforseo";
import { projectDomain } from "#server/services/serp/constants";
import { parseResearchTarget } from "~~/shared/utils/research-target";

/**
 * The project's own domain for backlink research: how the host of a target is
 * compared with it. Both sides go through `parseResearchTarget` (international
 * names become ASCII, `www.` goes) and then `comparableDomain`, the comparison
 * the SERP code uses, so `Müller.de` and `xn--mller-kva.de` are one domain.
 */

function hostOf(input: string): string {
  const parsed = parseResearchTarget(input);
  return comparableDomain(
    parsed.ok ? parsed.target.host : projectDomain(input),
  );
}

export function ownHostOf(project: Pick<ProjectRow, "rootUrl">): string {
  return hostOf(project.rootUrl);
}

/** The target host is the project's domain or a name below it. */
export function isOwnDomainOrBelow(
  project: Pick<ProjectRow, "rootUrl">,
  host: string,
): boolean {
  const own = ownHostOf(project);
  const candidate = comparableDomain(host);
  return candidate === own || candidate.endsWith(`.${own}`);
}

/** The project's domain itself with all subdomains: what the archive records. */
export function isArchiveTarget(
  project: Pick<ProjectRow, "rootUrl">,
  target: { host: string; path: string; scope: string },
): boolean {
  return (
    target.scope === "subdomains" &&
    target.path === "" &&
    comparableDomain(target.host) === ownHostOf(project)
  );
}
