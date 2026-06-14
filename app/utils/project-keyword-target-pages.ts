import type { KeywordTargetStatus } from "~~/shared/types/keyword-target-pages";

export function targetStatusLabel(status: KeywordTargetStatus) {
  if (status === "ok") return "OK";
  if (status === "mismatch") return "Abweichung";
  return "Nicht gesetzt";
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
  status: KeywordTargetStatus,
  targetPageRanks: boolean,
) {
  if (status === "ok") return "Zielseite ist beste rankende Seite";
  if (status === "mismatch" && targetPageRanks) {
    return "Eine andere Seite rankt vor der Zielseite";
  }
  if (status === "mismatch") return "Zielseite rankt aktuell nicht";
  return "Keine Zielseite festgelegt";
}
