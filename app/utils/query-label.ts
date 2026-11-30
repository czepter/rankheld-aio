/* The server names two buckets in German: the clicks without a search query and
   the unassigned keyword. Both are the app's own words, not search queries, so
   they are shown in the app's language. Only for display: keys, links and
   requests keep the server's value. */
import { isUnassignedKeywordQuery } from "~~/shared/utils/project-unassigned-keyword";

type Translate = (key: string) => string;

export const queryLabel = (t: Translate, query: string) =>
  isUnassignedKeywordQuery(query) ? t("detail.common.unassignedQuery") : query;

/** A driver of one day; the anonymized one is flagged, whatever its text. */
export const driverLabel = (
  t: Translate,
  row: { query: string; isAnonymized: boolean },
) =>
  row.isAnonymized
    ? t("detail.day.anonymizedQueries")
    : queryLabel(t, row.query);
