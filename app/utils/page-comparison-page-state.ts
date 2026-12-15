/* The problem bars of the comparison: a page that could not be read, or a
   whole analysis that failed. */
import type { PageComparisonDto } from "~~/shared/types/page-comparison";

export type ProblemText = { key: string; params: Record<string, unknown> };

/** "{domain} hat den Abruf der Seite blockiert." and the failed variant. */
export function pageProblem(page: {
  status: string;
  domain: string;
}): ProblemText | null {
  if (page.status === "blocked") {
    return {
      key: "pageComparison.blocked",
      params: { domain: page.domain },
    };
  }
  if (page.status === "failed") {
    return {
      key: "pageComparison.pageFailed",
      params: { domain: page.domain },
    };
  }
  return null;
}

/** Every page with a problem, in column order. */
export function pageProblems(
  cmp: Pick<PageComparisonDto, "pages">,
): (ProblemText & { slot: number; url: string })[] {
  return cmp.pages.flatMap((page) => {
    const problem = pageProblem(page);
    return problem ? [{ ...problem, slot: page.slot, url: page.url }] : [];
  });
}

/** The whole analysis failed: the one generic line. */
export function comparisonProblem(
  cmp: Pick<PageComparisonDto, "status">,
): ProblemText | null {
  return cmp.status === "failed"
    ? { key: "pageComparison.failed", params: {} }
    : null;
}
