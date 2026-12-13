/**
 * What the project says its pages are for, as the checks read it: keyword and
 * place per URL, the brand, and tracked keywords no page is meant for.
 */

import * as pageTargetRepo from "#server/repositories/page-target.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { loadBrandSpec } from "#server/services/gsc/brand";
import { classifyBrand } from "~~/shared/utils/brand-match";
import { isBrandOnlyTitle, mentions } from "~~/shared/utils/target-match";

export type Target = { keyword: string; place: string | null };

/** Same keyword and same place, however they are typed. */
export const targetKey = ({ keyword, place }: Target) =>
  `${keyword.toLocaleLowerCase("de")}\n${(place ?? "").toLocaleLowerCase("de")}`;

export async function loadTargetFacts(projectId: number) {
  const [rows, { spec }, tracked] = await Promise.all([
    pageTargetRepo.listWithUrlByProjectId(projectId),
    loadBrandSpec(projectId),
    trackedKeywordRepo.listByProject(projectId),
  ]);
  const byUrl = new Map<string, Target>(
    rows.map(({ url, keyword, place }) => [url, { keyword, place }]),
  );
  const brandTerms = [
    ...spec.terms,
    ...spec.rules
      .filter((rule) => rule.effect === "brand")
      .map((rule) => rule.term),
  ];

  // Without any page keyword every tracked keyword would be listed.
  const covered = (keyword: string) =>
    rows.some((target) =>
      mentions(`${target.keyword} ${target.place ?? ""}`, keyword),
    );
  const keywordsWithoutPage =
    rows.length === 0
      ? []
      : [
          ...new Set(
            tracked
              .filter(
                (row) =>
                  row.active &&
                  row.targetPageId === null &&
                  classifyBrand(row.keyword, spec) === "non_brand" &&
                  !covered(row.keyword),
              )
              .map((row) => row.keyword),
          ),
        ].sort();

  return {
    keywordsWithoutPage,
    of: (url: string) => byUrl.get(url),
    /** A crawled page with its target and whether its title is only brand. */
    enrich<P extends { url: string; title: string | null }>(page: P) {
      return {
        ...page,
        target: byUrl.get(page.url) ?? null,
        brandOnlyTitle:
          brandTerms.length > 0 && page.title
            ? isBrandOnlyTitle(page.title, brandTerms)
            : null,
      };
    },
  };
}

export type TargetFacts = Awaited<ReturnType<typeof loadTargetFacts>>;
