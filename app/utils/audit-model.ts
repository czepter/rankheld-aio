/*
 * What the audit pages say about a run, a refused request and the start form.
 * Everything here returns i18n keys below `audit.`; the pages translate them.
 */
import {
  DEFAULT_MAX_PAGES,
  MAX_EXCLUDE_PATTERN_LENGTH,
  MAX_EXCLUDE_PATTERNS,
  MAX_MAX_PAGES,
  MIN_MAX_PAGES,
} from "~~/shared/utils/audit-limits";
import type { AuditOptions, AuditRunDto } from "~~/shared/types/audit";

import type { RhChipTone } from "./rh-types";

type Params = Record<string, string | number>;

export const isActiveRun = (run: Pick<AuditRunDto, "status">) =>
  run.status === "queued" || run.status === "running";

export type AuditChip = { key: string; tone: RhChipTone };

/** How a run stands, in one word. */
export function runChip(
  run: Pick<AuditRunDto, "status" | "stopReason" | "isComplete" | "prunedAt">,
): AuditChip {
  const chip = (key: string, tone: RhChipTone): AuditChip => ({
    key: `audit.status.${key}`,
    tone,
  });
  if (run.prunedAt) return chip("pruned", "neutral");
  if (run.status === "queued") return chip("queued", "neutral");
  if (run.status === "running") return chip("running", "blue");
  if (run.status === "blocked") return chip("blocked", "warn");
  if (run.status === "failed") return chip("failed", "bad");
  if (run.status === "cancelled") return chip("cancelled", "neutral");
  if (run.isComplete) return chip("complete", "ok");
  if (run.stopReason === "page_limit") return chip("pageLimit", "neutral");
  if (run.stopReason === "time_limit") return chip("timeLimit", "neutral");
  if (run.stopReason === "rate_limited") return chip("rateLimited", "warn");
  if (run.stopReason === "render_limit") return chip("renderLimit", "neutral");
  return chip("done", "ok");
}

export type AuditNotice = {
  titleKey: string;
  textKey: string;
  params: Params;
  /** The number that picks singular or plural in the title and the text. */
  plural: number;
  /** Search Console is where the reader can fix it. */
  gscLink: boolean;
};

const hostOf = (url: string) =>
  URL.canParse(url) ? new URL(url).hostname : url;

const FAILURES: Record<string, string> = {
  SEARCH_CONSOLE_UNAVAILABLE: "searchConsole",
  QUEUE_UNAVAILABLE: "queue",
  START_URL_EXCLUDED: "startExcluded",
  TOO_MANY_REDIRECTS: "redirects",
  INVALID_REDIRECT: "redirects",
  INTERNAL_ERROR: "internal",
};

function noticeName(run: AuditRunDto): string | null {
  if (run.prunedAt) return "pruned";
  if (run.status === "cancelled") return "cancelled";
  if (run.status === "blocked") {
    if (run.blockReason === "robots_disallowed") return "robotsDisallowed";
    if (run.blockReason === "robots_unreachable") return "robotsUnreachable";
    return "refusedBySite";
  }
  if (run.status === "failed") {
    if (run.blockReason === "no_property") return "noProperty";
    if (run.blockReason === "host_not_covered") return "hostNotCovered";
    if (run.stopReason === "worker_restart") return "workerRestart";
    if (!run.errorMessage) return "internal";
    return FAILURES[run.errorMessage] ?? "unreachable";
  }
  if (run.status !== "completed") return null;
  if (run.stopReason === "page_limit") return "pageLimit";
  if (run.stopReason === "time_limit") return "timeLimit";
  if (run.stopReason === "rate_limited") return "rateLimited";
  if (run.stopReason === "render_limit") return "renderLimit";
  return run.urlsDropped > 0 ? "dropped" : null;
}

/** Why a run does not show everything, if it does not. */
export function runNotice(run: AuditRunDto): AuditNotice | null {
  const name = noticeName(run);
  if (!name) return null;
  return {
    titleKey: `audit.notice.${name}.title`,
    textKey: `audit.notice.${name}.text`,
    params: {
      pages: run.pagesCrawled,
      remaining: run.frontierRemaining + run.urlsDropped,
      dropped: run.urlsDropped,
      rendered: run.renderedPages,
      host: hostOf(run.startUrl),
      code: run.errorMessage ?? "",
    },
    plural:
      name === "renderLimit"
        ? run.renderedPages
        : name === "dropped"
          ? run.urlsDropped
          : run.pagesCrawled,
    gscLink: name === "noProperty" || name === "hostNotCovered",
  };
}

export type AuditRequestError = {
  key: string;
  params: Params;
  gscLink: boolean;
  /** Another audit of this project is the obstacle. */
  runActive: boolean;
};

const REFUSALS: Record<string, string> = {
  AUDIT_INVALID_OPTIONS: "invalidOptions",
  AUDIT_INVALID_START_URL: "invalidStartUrl",
  AUDIT_START_URL_EXCLUDED: "startExcluded",
  AUDIT_RENDER_UNAVAILABLE: "renderUnavailable",
  AUDIT_RUN_ACTIVE: "runActive",
  AUDIT_RUN_NOT_ACTIVE: "runNotActive",
};

/** What to say when an audit request was refused. */
export function requestError(error: unknown): AuditRequestError {
  const failure = error as {
    statusCode?: number;
    data?: {
      statusMessage?: string;
      data?: { reason?: string; host?: string; propertyUrl?: string };
    };
  } | null;
  const code = failure?.data?.statusMessage ?? "";
  const detail = failure?.data?.data;
  const result = (name: string, params: Params = {}): AuditRequestError => ({
    key: `audit.errors.${name}`,
    params,
    gscLink: name === "noProperty" || name === "hostNotCovered",
    runActive: name === "runActive",
  });

  if (code === "AUDIT_HOST_NOT_ALLOWED") {
    if (detail?.reason === "no_property") return result("noProperty");
    return result("hostNotCovered", {
      host: detail?.host ?? "",
      property: detail?.propertyUrl ?? "",
    });
  }
  const known = REFUSALS[code];
  if (known) return result(known);
  return result(failure?.statusCode === 503 ? "unavailable" : "generic");
}

/** Why the schedule skipped its last run. */
export function skipReasonKey(reason: string): string {
  const known: Record<string, string> = {
    no_property: "noProperty",
    host_not_covered: "hostNotCovered",
    AUDIT_RUN_ACTIVE: "runActive",
  };
  return `audit.schedule.skipped.${known[reason] ?? "other"}`;
}

export type AuditForm = {
  /** Empty means the project's own address. */
  startUrl: string;
  maxPages: string | number;
  renderJavascript: boolean;
  excludePaths: string[];
};

export function formFrom(
  options: AuditOptions | null | undefined,
  renderAvailable: boolean,
): AuditForm {
  return {
    startUrl: options?.startUrl ?? "",
    maxPages: String(options?.maxPages ?? DEFAULT_MAX_PAGES),
    renderJavascript: renderAvailable && (options?.renderJavascript ?? false),
    excludePaths: [...(options?.excludePaths ?? [])],
  };
}

/** On unless the saved options say off; never on without the render service. */
export function lighthouseFrom(
  options: AuditOptions | null | undefined,
  renderAvailable: boolean,
): boolean {
  return renderAvailable && (options?.lighthouse ?? "auto") === "auto";
}

/**
 * The drawer's starting position of the switch. Only a schedule holds a real
 * choice: runs from before the switch exist with "off" that nobody picked, so
 * the options of the last run are not read.
 */
export function drawerLighthouse(
  schedule: { options: AuditOptions } | null | undefined,
  renderAvailable: boolean,
): boolean {
  return lighthouseFrom(schedule?.options, renderAvailable);
}

export function lighthouseOption(
  on: boolean,
  renderAvailable: boolean,
): AuditOptions["lighthouse"] {
  return on && renderAvailable ? "auto" : "off";
}

export function isValidMaxPages(value: string | number): boolean {
  const pages = Number(value);
  return (
    Number.isInteger(pages) && pages >= MIN_MAX_PAGES && pages <= MAX_MAX_PAGES
  );
}

/** The patterns with `input` added; unchanged if it cannot be. */
export function addPattern(patterns: string[], input: string): string[] {
  const pattern = input.trim();
  if (
    !pattern ||
    pattern.length > MAX_EXCLUDE_PATTERN_LENGTH ||
    patterns.length >= MAX_EXCLUDE_PATTERNS ||
    patterns.includes(pattern)
  ) {
    return patterns;
  }
  return [...patterns, pattern];
}

/** `lighthouse` is left out unless given: the server default applies. */
export function requestBody(
  form: AuditForm,
  lighthouse?: AuditOptions["lighthouse"],
) {
  const startUrl = form.startUrl.trim();
  return {
    ...(startUrl && { startUrl }),
    ...(lighthouse && { lighthouse }),
    maxPages: Number(form.maxPages),
    renderJavascript: form.renderJavascript,
    excludePaths: form.excludePaths,
  };
}

export function durationParts(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return {
    hours: Math.floor(seconds / 3600),
    minutes: Math.floor((seconds % 3600) / 60),
    seconds: seconds % 60,
  };
}

/** The two largest units of a duration. */
export function durationText(
  t: (key: string, params: Params) => string,
  ms: number,
): string {
  const { hours, minutes, seconds } = durationParts(ms);
  if (hours > 0) return t("audit.duration.hours", { hours, minutes });
  if (minutes > 0) return t("audit.duration.minutes", { minutes, seconds });
  return t("audit.duration.seconds", { seconds });
}

export function statusTone(status: number | null): RhChipTone {
  if (status === null) return "neutral";
  if (status >= 500) return "bad";
  if (status >= 400) return "warn";
  if (status >= 300) return "neutral";
  return "ok";
}
