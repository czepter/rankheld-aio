import * as pageRepo from "#server/repositories/page.repo";
import {
  classifySitemapState,
  sitemapIdentityKeys,
  statusBucket,
  type SitemapState,
} from "#server/utils/project-pages";

type CoveragePage = {
  id: number;
  url: string;
  statusCode: number | null;
};

const withAndWithoutTrailingSlash = (url: string) => [
  url,
  url.endsWith("/") ? url.replace(/\/+$/, "") : `${url}/`,
];

/**
 * Sitemap coverage of a project's pages, judged the same way for the pages
 * list and the daily rollup so their numbers agree.
 *
 * `liveSitemapUrls` is exact membership of the page URLs (plus the redirect
 * targets, which only widens the lookup). `stateOf` additionally credits a
 * redirecting page whose target is listed, which matters because the
 * redirect itself should never be in a sitemap. Final URLs are only loaded
 * for 3xx pages.
 */
export async function loadSitemapCoverage(
  projectId: number,
  pages: readonly CoveragePage[],
) {
  const redirecting = pages.filter(
    (page) => statusBucket(page.statusCode) === "3xx",
  );
  const finalUrlByPageId = await pageRepo.findLatestFinalUrlsByPageIds(
    projectId,
    redirecting.map((page) => page.id),
  );

  // Membership is matched on exact strings, so a target is looked up in both
  // spellings.
  const lookup = new Set(pages.map((page) => page.url));
  for (const finalUrl of finalUrlByPageId.values()) {
    for (const spelling of withAndWithoutTrailingSlash(finalUrl)) {
      lookup.add(spelling);
    }
  }

  const liveSitemapUrls = await pageRepo.findLiveSitemapMembershipUrlSet(
    projectId,
    [...lookup],
  );
  const liveKeys = sitemapIdentityKeys(liveSitemapUrls);

  return {
    liveSitemapUrls,
    stateOf: (page: CoveragePage): SitemapState =>
      classifySitemapState(
        { ...page, finalUrl: finalUrlByPageId.get(page.id) },
        liveSitemapUrls,
        liveKeys,
      ),
  };
}
