/*
 * The pure rules of the AI visibility pages (RANKH-110): what one result cell
 * says, which result belongs to which question version, and how foreign text
 * is shown. Answers and source titles come from outside: they are only ever
 * rendered as text, and a link is kept only with http or https.
 */
import type {
  AiVisibilityQuestionDetailDto,
  AiVisibilityQuestionDto,
  AiVisibilityResultDto,
  AiVisibilityRunDto,
} from "~~/shared/types/ai-visibility";
import { displayDomain } from "~~/shared/utils/project-relative-url";

/** The column order of the result table; unknown engines follow. */
export const ENGINE_ORDER = ["chatgpt", "gemini", "google_ai_mode"] as const;

export function orderEngines(engines: readonly string[]): string[] {
  const rank = (engine: string) => {
    const at = (ENGINE_ORDER as readonly string[]).indexOf(engine);
    return at < 0 ? ENGINE_ORDER.length : at;
  };
  return [...engines].sort((a, b) => rank(a) - rank(b));
}

/** The names of the switched-on AI searches as one phrase, "A, B und C". */
export function engineList(
  engines: readonly string[],
  name: (engine: string) => string,
  locale: string,
): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(
    orderEngines(engines).map(name),
  );
}

/**
 * What one cell says. Every kind has its own icon and words, so no two are told
 * apart by colour alone: "keine KI-Antwort" is neither "nicht genannt" nor
 * "fehlgeschlagen".
 */
export type ResultKind =
  | "mentionedLinked"
  | "mentioned"
  | "linked"
  | "notMentioned"
  | "noAnswer"
  | "failed"
  | "skipped"
  | "pending"
  | "unchecked";

/** A result as the cell needs it; `no_answer` arrives with the core update. */
type ResultLike = Pick<
  AiVisibilityResultDto,
  "mentioned" | "linked" | "failureCode"
> & { state: string };

/** A refusal by a spend limit is a skipped answer, not a failed one. */
export const isSpendSkip = (failureCode: string | null | undefined) =>
  !!failureCode && failureCode.startsWith("spend_limit");

export function resultKind(result: ResultLike | null | undefined): ResultKind {
  if (!result) return "unchecked";
  switch (result.state) {
    case "pending":
      return "pending";
    case "no_answer":
      return "noAnswer";
    case "failed":
      return isSpendSkip(result.failureCode) ? "skipped" : "failed";
    case "done":
      if (result.mentioned && result.linked) return "mentionedLinked";
      if (result.mentioned) return "mentioned";
      if (result.linked) return "linked";
      /* `done` always carries both; anything else is not a "no". */
      return result.mentioned === false ? "notMentioned" : "failed";
    default:
      return "failed";
  }
}

/** Icon and tone per kind. The tone only backs what icon and words say. */
export const RESULT_LOOK: Record<
  ResultKind,
  { icon: string; tone: "ok" | "none" | "bad" | "muted" }
> = {
  mentionedLinked: { icon: "lucide:check", tone: "ok" },
  mentioned: { icon: "lucide:check", tone: "ok" },
  linked: { icon: "lucide:link", tone: "ok" },
  notMentioned: { icon: "lucide:x", tone: "none" },
  noAnswer: { icon: "lucide:message-square-off", tone: "muted" },
  failed: { icon: "lucide:triangle-alert", tone: "bad" },
  skipped: { icon: "lucide:circle-pause", tone: "muted" },
  pending: { icon: "lucide:loader-circle", tone: "muted" },
  unchecked: { icon: "lucide:clock", tone: "muted" },
};

/** A question reads the results of its current version only. */
type QuestionLike = Pick<AiVisibilityQuestionDto, "cuid"> & {
  versionId?: number;
};

export type ResultRow<Q extends QuestionLike> = {
  question: Q;
  /** Per engine, the latest result of the current version, or null. */
  cells: Record<string, AiVisibilityResultDto | null>;
};

export function resultRows<Q extends QuestionLike>(
  questions: readonly Q[],
  results: readonly AiVisibilityResultDto[],
  engines: readonly string[],
): ResultRow<Q>[] {
  return questions.map((question) => {
    const own = results.filter(
      (result) =>
        result.questionCuid === question.cuid &&
        /* An older wording keeps its answers to itself. */
        (question.versionId === undefined ||
          result.versionId === question.versionId),
    );
    const cells: Record<string, AiVisibilityResultDto | null> = {};
    for (const engine of engines) {
      cells[engine] =
        own
          .filter((result) => result.engine === engine)
          .sort((a, b) => b.periodStart.localeCompare(a.periodStart))[0] ??
        null;
    }
    return { question, cells };
  });
}

/** `spend_limit:project_month` → `projectMonth`; unknown reasons → `other`. */
export type SkipReason =
  | "projectMonth"
  | "accountMonth"
  | "instanceDay"
  | "instanceMonth"
  | "noQuestions"
  | "awaitingConfirmation"
  | "other";

export function skipReason(code: string | null | undefined): SkipReason {
  if (!code) return "other";
  if (code === "no_active_questions" || code === "no_questions") {
    return "noQuestions";
  }
  if (code === "awaiting_confirmation") return "awaitingConfirmation";
  const scope = code.startsWith("spend_limit:")
    ? code.slice("spend_limit:".length)
    : null;
  switch (scope) {
    case "project_month":
      return "projectMonth";
    case "account_month":
      return "accountMonth";
    case "instance_day":
      return "instanceDay";
    case "instance_month":
      return "instanceMonth";
    default:
      return code.startsWith("spend_limit") ? "projectMonth" : "other";
  }
}

/** Why one answer failed, as a key of `aiVisibility.failure`. */
export function failureReason(
  code: string | null | undefined,
): "timeout" | "provider" | "other" {
  if (code === "timeout") return "timeout";
  if (code && /^(provider|status|http|\d)/.test(code)) return "provider";
  return "other";
}

/** The run is still collecting answers: how many are in. */
export function runProgress(
  run: AiVisibilityRunDto | null,
  results: readonly AiVisibilityResultDto[],
): { done: number; total: number } | null {
  if (!run || run.state !== "running") return null;
  const current = results.filter(
    (result) => result.periodStart === run.periodStart,
  );
  if (!current.length) return null;
  return {
    done: current.filter((result) => result.state !== "pending").length,
    total: current.length,
  };
}

/** Engines whose every answer of this run failed, not for a limit. */
export function failedEngines(
  run: AiVisibilityRunDto | null,
  results: readonly AiVisibilityResultDto[],
  engines: readonly string[],
): string[] {
  if (!run) return [];
  return engines.filter((engine) => {
    const own = results.filter(
      (result) =>
        result.engine === engine && result.periodStart === run.periodStart,
    );
    return (
      own.length > 1 && own.every((result) => resultKind(result) === "failed")
    );
  });
}

/**
 * Whether results from before a run are there to be seen: a skipped run asked
 * nothing, so the table shows the weeks before it, if there are any.
 */
export function hasEarlierResults(
  run: Pick<AiVisibilityRunDto, "periodStart"> | null,
  results: readonly Pick<AiVisibilityResultDto, "periodStart">[],
): boolean {
  if (!run) return false;
  return results.some((result) => result.periodStart < run.periodStart);
}

/** Monday of the ISO week after `now`, UTC, `YYYY-MM-DD`: the next run. */
export function nextRunDay(now: Date): string {
  const day = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const toMonday = (8 - day.getUTCDay()) % 7 || 7;
  day.setUTCDate(day.getUTCDate() + toMonday);
  return day.toISOString().slice(0, 10);
}

/** Only http and https links are drawn as links; anything else is text. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

/** A link to one's own domain or a subdomain of it. */
export function isOwnDomain(domain: string, own: string | null | undefined) {
  if (!own) return false;
  const host = domain.toLowerCase().replace(/^www\./, "");
  const mine = own.toLowerCase().replace(/^www\./, "");
  return host === mine || host.endsWith(`.${mine}`);
}

/** "Beispielstudio, Studio Beispiel" → two spellings, trimmed, no blanks. */
export function splitVariants(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => {
      const key = part.toLowerCase();
      if (!part || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export type TextPart = { text: string; mark: boolean };

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The answer split into plain pieces, with the brand's spellings marked. The
 * template prints every piece as text: nothing in an answer becomes markup.
 */
export function markBrand(text: string, names: readonly string[]): TextPart[] {
  const terms = names.map((name) => name.trim()).filter(Boolean);
  if (!text || !terms.length) return [{ text, mark: false }];
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(${terms
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp)
      .join("|")})(?![\\p{L}\\p{N}])`,
    "giu",
  );
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at), mark: false });
    parts.push({ text: match[0], mark: true });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), mark: false });
  return parts;
}

type DetailResult = AiVisibilityQuestionDetailDto["results"][number];

export type HistoryBlock = {
  versionId: number;
  /** The wording of an older version; null for the current one. */
  oldText: string | null;
  /** When the last run of the older wording took place, ISO time. */
  until: string | null;
  results: DetailResult[];
};

/**
 * The runs of one engine, newest first, cut where the wording changed: answers
 * to an older wording stay apart and say what was asked.
 */
export function historyBlocks(
  detail: Pick<AiVisibilityQuestionDetailDto, "versions" | "results">,
  engine: string,
  currentVersionId?: number,
): HistoryBlock[] {
  const versions = [...detail.versions].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const current = currentVersionId ?? versions[0]?.id;
  const own = detail.results
    .filter((result) => result.engine === engine)
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart));
  const blocks: HistoryBlock[] = [];
  for (const result of own) {
    let block = blocks[blocks.length - 1];
    if (!block || block.versionId !== result.versionId) {
      const isCurrent = result.versionId === current;
      block = {
        versionId: result.versionId,
        oldText: isCurrent ? null : result.questionText,
        until: isCurrent ? null : result.runCreatedAt,
        results: [],
      };
      blocks.push(block);
    }
    block.results.push(result);
  }
  return blocks;
}

/** "21.12." in German, "Dec 21" in English; a UTC day or ISO time. */
export function formatAiDayMonth(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: locale.startsWith("de") ? "2-digit" : "short",
    timeZone: "UTC",
  })
    .format(new Date(`${day.slice(0, 10)}T00:00:00Z`))
    .replace(/(\d{2})\.(\d{2})$/, "$1.$2.");
}

/** "21.12.2026"; a UTC day or ISO time. */
export function formatLongDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));
}

/**
 * The one limit note of an AI visibility view; the grey paid buttons point to
 * it with `aria-describedby`. A page shows at most one.
 */
export const AI_VISIBILITY_LIMIT_NOTE_ID = "ai-visibility-limit-note";

/** "example.com" for the brand hint, without "https://" or a trailing slash. */
export const brandDomain = (domain: string | null | undefined) =>
  domain ? displayDomain(domain) || null : null;

/*
 * Keyboard focus after an action (RANKH-133 3, 4, 10). Template refs are an
 * element or a component; a component is focused through its root element.
 */
export type FocusRef = { focus?: () => void; $el?: unknown } | null | undefined;

/** The element of a template ref that can take focus, or null. */
export function focusable(target: FocusRef): { focus: () => void } | null {
  const element = (target && "$el" in target ? target.$el : target) as
    { focus?: unknown } | null | undefined;
  return typeof element?.focus === "function"
    ? (element as { focus: () => void })
    : null;
}

/** Focuses the first of the targets that can take focus; true if one did. */
export function focusFirst(...targets: FocusRef[]): boolean {
  for (const target of targets) {
    const element = focusable(target);
    if (element) {
      element.focus();
      return true;
    }
  }
  return false;
}

/** Where the setup jumps when "Prüfung einschalten" finds an error. */
export type SetupErrorField = { question: number } | "brand" | null;

/**
 * The first field the setup refuses, in the order of the form: the questions
 * from the top, then the brand.
 */
export function firstSetupError(
  drafts: readonly { id: number; text: string }[],
  brandName: string,
  bounds: { min: number; max: number },
): SetupErrorField {
  const bad = drafts.find((draft) => {
    const length = draft.text.trim().length;
    return length < bounds.min || length > bounds.max;
  });
  if (bad) return { question: bad.id };
  return brandName.trim() ? null : "brand";
}

/**
 * The draft that takes the focus after the one at `index` was taken out of
 * `remaining`: the one that moved into its place, else the new last one.
 */
export function draftAfterRemoving<T>(
  remaining: readonly T[],
  index: number,
): T | null {
  if (!remaining.length) return null;
  return remaining[Math.min(index, remaining.length - 1)] ?? null;
}

/**
 * The two sentences of the notice about AI searches waiting for the cost
 * confirmation. Only who may spend can confirm; everyone else learns who can.
 * With every question paused there is no amount to confirm: that is said
 * instead of a button that is not there.
 */
export function pendingNoticeKeys(options: {
  canSpend: boolean;
  activeNow: number;
  othersRun: boolean;
}): { title: string; text: string } {
  const title = options.canSpend
    ? "aiVisibility.pending.title"
    : "aiVisibility.pending.titleReader";
  if (options.canSpend && options.activeNow === 0) {
    return { title, text: "aiVisibility.pending.resumeFirst" };
  }
  return {
    title,
    text:
      options.othersRun && options.activeNow > 0
        ? "aiVisibility.pending.othersRun"
        : "aiVisibility.pending.nothingRuns",
  };
}
