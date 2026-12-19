/* The analysis of a page comparison as the Markdown the page's "Für KI-Agent
   kopieren" puts on the clipboard: the same formatter, the same texts, all
   term rows, the weekly positions and the measures made from the gaps. */
import { getLocationByCode } from "#server/services/dataforseo/reference-data";
import { listComparisonMeasures } from "#server/services/measures/read";
import { getPageComparison } from "#server/services/page-comparison/get";
import { listPageComparisons } from "#server/services/page-comparison/list";
import { getComparisonPositionHistory } from "#server/services/page-comparison/positions";
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";
import {
  languageName,
  marketLabel,
  placeName,
} from "~~/shared/utils/market-names";
import { translator } from "~~/shared/utils/messages";
import { buildAgentText } from "~~/shared/utils/page-comparison-agent-text";

const LOCALES = { de, en };

export type AgentTextLocale = keyof typeof LOCALES;

export type ComparisonAgentText = {
  id: string;
  status: PageComparisonDto["status"];
  markdown: string;
};

/** The page of the comparison in the app, as the menu copies the address of
    the open page: the newest analysis needs no query, an older one carries
    `?analysis=` like `usePageComparison.select()` writes it. */
export function comparisonAppUrl(
  projectCuid: string,
  trackedKeywordCuid: string,
  locale: AgentTextLocale,
  olderAnalysisCuid?: string,
  base: string | undefined = process.env.BETTER_AUTH_URL,
): string | undefined {
  if (!base) return undefined;
  const prefix = locale === "de" ? "" : `/${locale}`;
  return `${base.replace(/\/+$/, "")}${prefix}/project/${encodeURIComponent(projectCuid)}/serp-tracking/rankings/${encodeURIComponent(trackedKeywordCuid)}/page-comparison${olderAnalysisCuid ? `?analysis=${encodeURIComponent(olderAnalysisCuid)}` : ""}`;
}

/** "Deutschland · Deutsch", as the header of the page shows the market. */
async function marketOf(
  cmp: Pick<PageComparisonDto, "locationCode" | "languageCode">,
  locale: AgentTextLocale,
): Promise<string> {
  const location = await getLocationByCode(cmp.locationCode);
  return marketLabel(
    placeName(location, locale),
    languageName(cmp.languageCode, locale),
  );
}

export async function getComparisonAgentText(
  userId: string,
  projectCuid: string,
  comparisonCuid: string,
  locale: AgentTextLocale = "de",
): Promise<ComparisonAgentText> {
  const [cmp, positions, measures] = await Promise.all([
    getPageComparison(userId, projectCuid, comparisonCuid, { allTerms: true }),
    getComparisonPositionHistory(userId, projectCuid, comparisonCuid),
    listComparisonMeasures(userId, projectCuid, comparisonCuid),
  ]);
  const newest = await listPageComparisons(
    userId,
    projectCuid,
    cmp.trackedKeywordId,
    { limit: 1 },
  );
  const older = newest.items[0]?.id === cmp.id ? undefined : cmp.id;
  const markdown = buildAgentText(
    {
      cmp,
      positions,
      measures: measures.measures,
      market: await marketOf(cmp, locale),
      appUrl: comparisonAppUrl(
        projectCuid,
        cmp.trackedKeywordId,
        locale,
        older,
      ),
      locale,
    },
    translator(LOCALES[locale]),
  );
  return { id: cmp.id, status: cmp.status, markdown };
}
