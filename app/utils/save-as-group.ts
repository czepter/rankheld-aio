/*
 * "Als Gruppe speichern" on the query list: the text filter becomes one
 * "contains" rule. Country and period are not properties of a group.
 */
import { normalizeProjectKeywordQuery } from "../../shared/utils/keyword-query-normalize";

/* The limits of the create endpoint. */
export const GROUP_NAME_MAX = 120;
export const GROUP_TERM_MAX = 200;

/* Translation keys: the page shows them in the chosen language. */
export const SAVE_GROUP_NO_TERM = "searchConsole.queries.noTerm";
export const SAVE_GROUP_TERM_TOO_LONG = "searchConsole.queries.termTooLong";

/** What the new-group form starts with. */
export type KeywordGroupPrefill = { name: string; term: string };

/** Either a prefill, or the reason why the button is disabled. */
export function saveAsGroupDraft(
  search: string,
):
  | { prefill: KeywordGroupPrefill; reason: null }
  | { prefill: null; reason: string } {
  if (!normalizeProjectKeywordQuery(search)) {
    return { prefill: null, reason: SAVE_GROUP_NO_TERM };
  }
  const term = search.trim();
  if (term.length > GROUP_TERM_MAX) {
    return { prefill: null, reason: SAVE_GROUP_TERM_TOO_LONG };
  }
  return { prefill: { name: term, term }, reason: null };
}

/** The translation key of the message for a failed save. */
export function groupSaveErrorMessage(error: unknown) {
  const data = (
    error as { data?: { statusMessage?: string; message?: string } } | null
  )?.data;
  const statusMessage =
    data?.statusMessage ??
    data?.message ??
    (error as { statusMessage?: string } | null)?.statusMessage;

  return statusMessage === "Gruppenname bereits vergeben"
    ? "detail.group.duplicateName"
    : "detail.group.saveError";
}
