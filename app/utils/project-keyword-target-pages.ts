import type { KeywordTargetStatus } from "~~/shared/types/keyword-target-pages";

export function targetStatusLabel(
  status: KeywordTargetStatus,
  t: (key: string) => string,
) {
  if (status === "ok") return t("searchConsole.queries.targetOk");
  if (status === "mismatch") return t("searchConsole.queries.targetMismatch");
  return "";
}

export function targetStatusClass(status: KeywordTargetStatus) {
  if (status === "ok") {
    return "border-[rgba(74,222,128,0.25)] bg-[rgba(74,222,128,0.1)] text-success";
  }
  if (status === "mismatch") {
    return "border-[rgba(248,113,113,0.25)] bg-[rgba(248,113,113,0.1)] text-danger";
  }
  return "border-border bg-secondary text-muted-foreground";
}

export function targetStatusSummary(
  t: (key: string) => string,
  status: KeywordTargetStatus,
  targetPageRanks: boolean,
) {
  if (status === "ok") return t("detail.targetSummary.ok");
  if (status === "mismatch" && targetPageRanks) {
    return t("detail.targetSummary.outranked");
  }
  if (status === "mismatch") return t("detail.targetSummary.notRanking");
  return t("detail.targetSummary.none");
}
