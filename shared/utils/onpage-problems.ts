/**
 * What makes a page one of the on-page problems, for the filters of the pages
 * list and for the agents' list of affected URLs.
 */
export type OnpageProblemPage = {
  statusCode: number | null;
  cwvStatus?: "good" | "needs-improvement" | "poor" | null;
  inSitemap?: boolean;
  /** A redirect whose target is listed needs no sitemap entry of its own. */
  sitemapState?: "listed" | "redirect-target-listed" | "missing";
};

const status = (page: OnpageProblemPage) => page.statusCode ?? 0;

const answers2xx = (page: OnpageProblemPage) =>
  status(page) >= 200 && status(page) < 300;

export const ONPAGE_PROBLEM_MATCHERS = {
  notFound: (page: OnpageProblemPage) => status(page) === 404,
  clientError: (page: OnpageProblemPage) =>
    status(page) >= 400 && status(page) < 500 && status(page) !== 404,
  serverError: (page: OnpageProblemPage) => status(page) >= 500,
  httpError: (page: OnpageProblemPage) => status(page) >= 400,
  httpNot2xx: (page: OnpageProblemPage) =>
    status(page) >= 300 && status(page) < 600,
  cwvPoor: (page: OnpageProblemPage) => page.cwvStatus === "poor",
  cwvNeedsImprovement: (page: OnpageProblemPage) =>
    page.cwvStatus === "needs-improvement",
  notInSitemap: (page: OnpageProblemPage) =>
    !page.inSitemap && page.sitemapState !== "redirect-target-listed",
  sitemapNot2xx: (page: OnpageProblemPage) =>
    page.inSitemap === true && !answers2xx(page),
};

/** The problem types of the on-page overview, in the order that breaks a tie. */
export const ONPAGE_PROBLEM_TYPE_KEYS = [
  "notFound",
  "clientError",
  "serverError",
  "cwvPoor",
  "cwvNeedsImprovement",
  "notInSitemap",
] as const;

/** The types that occur, largest first. */
export const countOnpageProblems = <T extends OnpageProblemPage>(
  list: readonly T[],
) =>
  ONPAGE_PROBLEM_TYPE_KEYS.map((key) => ({
    key,
    pages: list.filter(ONPAGE_PROBLEM_MATCHERS[key]),
  }))
    .filter((type) => type.pages.length > 0)
    .sort((a, b) => b.pages.length - a.pages.length);
