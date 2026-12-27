/** The measured value of a finding as a line of text. */

import type { Translate } from "./messages";
import { structuredDataMessage } from "./structured-data-messages";

type Value = Record<string, unknown>;
type Hop = { url: string; status: number | null };
type Target = Hop & { anchor: string };

const text = (value: unknown) => String(value ?? "");
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value : []);

const hopText = (hop: Hop) =>
  hop.status === null ? hop.url : `${hop.url} (${hop.status})`;

/** Empty for a check whose finding needs no value. */
export function findingValueText(
  checkId: string,
  value: Value,
  t: Translate,
): string {
  const say = (
    key: string,
    params: Record<string, string | number> = {},
    plural?: number,
  ) => t(`audit.values.${key}`, params, plural);
  const counted = (key: "words" | "scripts") =>
    say(key, params(key), Number(value[key]));
  const params = (...names: string[]) =>
    Object.fromEntries(
      names.map((name) => [name, value[name] as string | number]),
    );

  const wanted = () =>
    list<"keyword" | "place">(value.missing)
      .map((part) => say(`wanted.${part}`, { value: text(value[part]) }))
      .join(", ");

  switch (checkId) {
    case "target-title":
      return say("textMissing", {
        text: text(value.title),
        missing: wanted(),
      });
    case "target-description":
      return say("textMissing", {
        text: text(value.description),
        missing: wanted(),
      });
    case "title-brand-only":
      return say("quoted", { text: text(value.title) });
    case "target-h1":
      return say("h1Without", {
        texts: list<string>(value.texts).join("; "),
        keyword: text(value.keyword),
      });
    case "target-headings":
      return say(
        "noHeading",
        { headings: text(value.headings), missing: wanted() },
        Number(value.headings),
      );
    case "target-keyword-stuffing":
      return say(
        "stuffed",
        params("keyword", "hits", "words", "density", "threshold"),
      );
    case "target-shared-keyword":
      return say("sharedKeyword", {
        keyword: text(value.keyword),
        others: list<string>(value.others).join("; "),
      });
    case "keyword-without-page":
      return say("withoutPage", {
        count: text(value.count),
        keywords: list<string>(value.keywords).join(", "),
      });
    case "blocked-page":
      return say("blocked", {
        status: text(value.status),
        signal: say(`signal.${text(value.signal)}`),
      });
    case "server-error":
    case "broken-page":
    case "rate-limited-page":
      return say("status", params("status"));
    case "broken-internal-link":
      return say("brokenLinks", {
        count: text(value.count),
        targets: list<Target>(value.targets)
          .map((target) =>
            target.anchor
              ? `${hopText(target)} „${target.anchor}“`
              : hopText(target),
          )
          .join("; "),
      });
    case "javascript-rendering-suspected":
      return say("shell", {
        words: counted("words"),
        scripts: counted("scripts"),
      });
    case "crawl-rate-limited":
      return say("rateLimited", {
        refused: text(value.refused),
        seconds: Math.round(Number(value.waitedMs) / 1_000),
      });
    case "crawl-time-limit":
      return say("timeLimit", {
        pages: text(value.pages),
        minutes: Math.round(Number(value.durationMs) / 60_000),
      });
    case "crawl-credits-exhausted":
      return say("renderCap", params("rendered", "cap"), Number(value.cap));
    case "crawl-page-limit":
      return say("pageLimit", params("maxPages", "remaining"));
    case "duplicate-title":
      return say("duplicateText", {
        text: text(value.title),
        size: text(value.size),
      });
    case "duplicate-meta-description":
      return say("duplicateText", {
        text: text(value.description),
        size: text(value.size),
      });
    case "duplicate-content":
      return say("duplicateContent", {
        size: text(value.size),
        words: counted("words"),
      });
    case "multiple-h1":
      return say("headings", {
        count: text(value.count),
        texts: list<string>(value.texts).join("; "),
      });
    case "redirect-chain":
    case "redirect-loop":
      return list<Hop>(value.hops).map(hopText).join(" → ");
    case "canonical-conflict":
      return say("canonicals", params("html", "header"));
    case "thin-content":
      return counted("words");
    case "images-missing-alt":
      return say("images", params("missing", "total"), Number(value.total));
    case "orphan-page":
      return say("foundBy", {
        source: say(`source.${text(value.source)}`),
      });
    case "title-too-long":
    case "title-too-short":
      return say(
        "measuredText",
        { text: text(value.title), length: text(value.length) },
        Number(value.length),
      );
    case "meta-description-too-long":
    case "meta-description-too-short":
      return say(
        "measuredText",
        { text: text(value.description), length: text(value.length) },
        Number(value.length),
      );
    case "heading-order-skip":
      return say("headingSkip", params("from", "to"));
    case "slow-response":
      return say("milliseconds", params("ms"));
    case "noindex-page":
      return say("noindex", {
        directive: text(value.directive),
        source: say(`robots.${text(value.source)}`),
      });
    case "canonicalized-page":
      return say("canonical", params("target"));
    case "deep-page":
      return say("depth", params("depth"));
    case "structured-data-invalid-json":
      return t("audit.structuredData.invalid", {
        count: text(value.count),
        blocks: text(value.blocks),
      });
    case "structured-data-breadcrumb-errors":
    case "structured-data-breadcrumb-warnings":
    case "structured-data-product-snippet-errors":
    case "structured-data-product-snippet-warnings":
    case "structured-data-merchant-listing-errors":
    case "structured-data-merchant-listing-warnings":
      return list<string>(value.codes)
        .map((code) => structuredDataMessage(code, t))
        .join("; ");
    default:
      return "";
  }
}
