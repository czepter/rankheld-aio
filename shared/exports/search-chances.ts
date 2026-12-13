/** The exportable tables of Striking Distance: queries, tracked keywords and pages. */

import type { Translate } from "../utils/messages";
import type { OpportunityValueBasis } from "../utils/opportunity-score";
import type { ExportColumn, ExportTable } from "../utils/table-export";

import type { SearchOpportunityRow } from "../types/search-opportunities";
import type { SerpOpportunityRow } from "../types/serp-opportunities";
import type { StrikingDistanceRow } from "../types/striking-distance";

const column = <Row>(
  key: string,
  type: ExportColumn<Row>["type"],
  value: ExportColumn<Row>["value"],
): ExportColumn<Row> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

/** What the value number counts; empty without a value. */
const unit = (
  t: Translate,
  basis: OpportunityValueBasis | null,
  value: number | null,
) =>
  value === null || basis === null ? null : t(`exports.valueUnits.${basis}`);

/** `t` words the cells, in the language the headings are in. */
export const strikingDistanceTable = (
  t: Translate,
): ExportTable<StrikingDistanceRow> => ({
  key: "striking-distance",
  columns: [
    column("query", "text", (row) => row.query),
    column("score", "integer", (row) => row.score),
    column("impressions", "integer", (row) => row.impressions),
    column("clicks", "integer", (row) => row.clicks),
    column("ctr", "percent", (row) => row.ctr),
    column("position", "decimal", (row) => row.position),
    column("trend", "decimal", (row) => row.change),
    column("bestPage", "url", (row) => row.bestPage?.url ?? null),
    column("value", "decimal", (row) => row.value.raw),
    column("valueUnit", "text", (row) =>
      unit(t, row.value.basis, row.value.raw),
    ),
    column("desktop", "integer", (row) => row.serp?.desktop?.position),
    column("mobile", "integer", (row) => row.serp?.mobile?.position),
  ],
});

export const serpKeywordsTable = (
  t: Translate,
): ExportTable<SerpOpportunityRow> => ({
  key: "serp-keywords",
  columns: [
    column("keyword", "text", (row) => row.keyword),
    column("score", "integer", (row) => row.score),
    column("volume", "integer", (row) => row.searchVolume),
    column("desktop", "integer", (row) => row.desktop?.position),
    column("mobile", "integer", (row) => row.mobile?.position),
    column("rankingUrl", "url", (row) => row.rankingUrl),
    column("location", "text", (row) => row.locationName),
    column("group", "text", (row) => row.groupName),
    column("value", "decimal", (row) => row.value.raw),
    column("valueUnit", "text", (row) =>
      unit(t, row.value.basis, row.value.raw),
    ),
  ],
});

export const pageOpportunitiesTable = (
  t: Translate,
  basis: OpportunityValueBasis | null,
): ExportTable<SearchOpportunityRow> => ({
  key: "page-opportunities",
  columns: [
    column("url", "url", (row) => row.pageUrl),
    column("title", "text", (row) => row.pageTitle),
    column("score", "integer", (row) => row.score),
    column("impressions", "integer", (row) => row.demand.raw),
    column("candidateQueries", "integer", (row) => row.demand.candidateQueries),
    column("value", "decimal", (row) => row.value.raw),
    column("valueUnit", "text", (row) => unit(t, basis, row.value.raw)),
    column("avgPosition", "decimal", (row) => row.reachability.avgPosition),
    column("topQuery", "text", (row) => row.topQueries[0]?.query ?? null),
  ],
});
