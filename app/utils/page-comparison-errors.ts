/* What a refused start of an analysis means, read from the `$fetch` error. */

export type StartError =
  | { kind: "running"; comparisonId: string | null }
  | { kind: "dailyCap" }
  | { kind: "queueBusy"; retryAfterSeconds: number | null }
  | { kind: "queueUnavailable" }
  | {
      kind:
        | "invalidUrl"
        | "foreignDomain"
        | "duplicate"
        | "urlNotAllowed"
        | "rivalsCount";
      field?: string;
    }
  | { kind: "unknown" };

type ErrorData = {
  code?: string;
  field?: string;
  comparisonId?: string | null;
  retryAfterSeconds?: number;
};

const FIELD_KIND = {
  invalid_url: "invalidUrl",
  own_url_foreign_domain: "foreignDomain",
  duplicate_url: "duplicate",
  url_not_allowed: "urlNotAllowed",
  rivals_count: "rivalsCount",
} as const;

export function classifyStartError(error: unknown): StartError {
  const failure = error as
    { statusCode?: number; data?: { data?: ErrorData } } | null | undefined;
  const status = failure?.statusCode;
  const data = failure?.data?.data;
  const code = data?.code;
  if (status === 409 && code === "comparison_running") {
    return { kind: "running", comparisonId: data?.comparisonId ?? null };
  }
  if (status === 429 && code === "daily_cap_reached") {
    return { kind: "dailyCap" };
  }
  if (status === 503 && code === "queue_busy") {
    return {
      kind: "queueBusy",
      retryAfterSeconds:
        typeof data?.retryAfterSeconds === "number"
          ? data.retryAfterSeconds
          : null,
    };
  }
  if (status === 503 && code === "queue_unavailable") {
    return { kind: "queueUnavailable" };
  }
  if (status === 400 && code && code in FIELD_KIND) {
    return {
      kind: FIELD_KIND[code as keyof typeof FIELD_KIND],
      ...(data?.field ? { field: data.field } : {}),
    };
  }
  return { kind: "unknown" };
}

/** The `pageComparison.pickerErrors.*` key and its values for an error. */
export function startErrorText(error: StartError): {
  key: string;
  params?: Record<string, unknown>;
} | null {
  switch (error.kind) {
    case "running":
      return null;
    case "dailyCap":
      return { key: "pageComparison.pickerErrors.dailyCap" };
    case "queueBusy":
      return {
        key: "pageComparison.pickerErrors.queueBusy",
        params: {
          minutes: Math.max(
            1,
            Math.ceil((error.retryAfterSeconds ?? 300) / 60),
          ),
        },
      };
    case "queueUnavailable":
      return { key: "pageComparison.pickerErrors.queueUnavailable" };
    case "invalidUrl":
    case "rivalsCount":
      return { key: "pageComparison.pickerErrors.invalid" };
    case "foreignDomain":
      return { key: "pageComparison.pickerErrors.foreignDomain" };
    case "duplicate":
      return { key: "pageComparison.pickerErrors.duplicate" };
    case "urlNotAllowed":
      return { key: "pageComparison.pickerErrors.notAllowed" };
    default:
      return { key: "pageComparison.pickerErrors.failed" };
  }
}
