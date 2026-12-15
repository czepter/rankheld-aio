import type {
  DetailCollector,
  DocumentView,
} from "#server/services/crawl/extract-page-signals";
import {
  isElement,
  type Element,
  type Node,
} from "#server/services/crawl/html-tree";
import {
  isObject,
  typesOf,
  type JsonLdNode,
  type JsonLdRead,
} from "#server/services/crawl/structured-data/extract";
import type { PageComparisonSignals } from "~~/shared/types/page-comparison";

import { attrOf, parentOf, textOf } from "./dom";

const AUTHOR_MAX = 120;
const SOURCES_MAX = 50;
const MIN_YEAR = 1995;
const DAY_MS = 24 * 60 * 60_000;

const AUTHOR_CLASS = /(^|[-_ ])(author|autor|autorin|byline)([-_ ]|$)/i;
const IMPRINT = /impressum|imprint|legal-?notice|anbieterkennzeichnung/i;
const CONTACT = /kontakt|contact|kontaktformular/i;
/** A path segment that is an about page, whole: "/team/" counts, "/teamevents/" and "/portraitfotografie/" do not. */
const ABOUT_SEGMENT =
  /^(wir-)?(ueber|über)-(uns|mich)$|^about(-us)?$|^(unser-)?team$|^unternehmen$|^portrait$/i;
/** The words of a link text, whole. */
const ABOUT_TEXT =
  /(^|[^\p{L}])(wir )?(über|ueber) (uns|mich)|(^|[^\p{L}])(about( us)?|(unser )?team)([^\p{L}]|$)/iu;

const isAboutLink = (path: string, anchor: string) =>
  path
    .split("/")
    .some((segment) => ABOUT_SEGMENT.test(segment.replace(/\.\w+$/, ""))) ||
  ABOUT_TEXT.test(anchor);

const SOCIAL_HOSTS = [
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "x.com",
  "twitter.com",
  "pinterest.com",
  "pinterest.de",
  "youtube.com",
  "youtu.be",
  "tiktok.com",
  "whatsapp.com",
  "wa.me",
  "t.me",
  "xing.com",
  "maps.app.goo.gl",
];
const SHARE_LINK = /sharer|intent\/tweet|share\?/i;

const tokensOf = (value: string | undefined) =>
  value?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];

const hasToken = (element: Element, name: string, token: string) =>
  tokensOf(attrOf(element, name)).includes(token);

export function jsonLdTexts(view: DocumentView): string[] {
  return view.elements
    .filter(
      (element) =>
        element.tagName === "script" &&
        attrOf(element, "type")?.split(";")[0]?.trim().toLowerCase() ===
          "application/ld+json",
    )
    .map((script) =>
      script.childNodes
        .map((child) =>
          child.nodeName === "#text" ? (child as { value: string }).value : "",
        )
        .join(""),
    );
}

function isSocial(host: string, path: string): boolean {
  if (
    SOCIAL_HOSTS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    )
  ) {
    return true;
  }
  if (host.startsWith("maps.google.")) return true;
  return /^(www\.)?google\.[a-z.]+$/.test(host) && path.startsWith("/maps");
}

function authorNameOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    for (const entry of value) {
      const name = authorNameOf(entry);
      if (name) return name;
    }
    return "";
  }
  if (isObject(value) && typeof value.name === "string")
    return value.name.trim();
  return "";
}

const clean = (value: string | undefined | null) =>
  (value ?? "").trim().slice(0, AUTHOR_MAX);

function numberOf(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

export function createTrustCollector(now: Date): {
  collector: Pick<DetailCollector, "onElement">;
  result(
    view: DocumentView,
    jsonLd: JsonLdRead,
  ): PageComparisonSignals["trust"];
} {
  const contentAnchors: Element[] = [];
  const collector: Pick<DetailCollector, "onElement"> = {
    onElement(element, inContent) {
      if (inContent && element.tagName === "a") contentAnchors.push(element);
    },
  };

  const validDate = (value: unknown): number | null => {
    if (typeof value !== "string" || !value.trim()) return null;
    const time = Date.parse(value.trim());
    if (Number.isNaN(time)) return null;
    if (new Date(time).getUTCFullYear() < MIN_YEAR) return null;
    return time > now.getTime() + DAY_MS ? null : time;
  };

  const authorFromAncestors = (element: Element): boolean => {
    let node: Node | null = element;
    while (node) {
      if (
        isElement(node) &&
        (AUTHOR_CLASS.test(attrOf(node, "class") ?? "") ||
          AUTHOR_CLASS.test(attrOf(node, "itemprop") ?? ""))
      ) {
        return true;
      }
      node = parentOf(node);
    }
    return false;
  };

  return {
    collector,
    result(view, jsonLd) {
      const metas = view.elements.filter((e) => e.tagName === "meta");
      const metaContent = (names: string[]) =>
        metas
          .filter((meta) => {
            const key = (
              attrOf(meta, "name") ??
              attrOf(meta, "property") ??
              ""
            ).toLowerCase();
            const property = (attrOf(meta, "property") ?? "").toLowerCase();
            return names.includes(key) || names.includes(property);
          })
          .map((meta) => attrOf(meta, "content") ?? "");
      const nodes = jsonLd.nodes;

      let authorName = "";
      for (const node of nodes) {
        if ("author" in node) {
          authorName = authorNameOf(node.author);
          if (authorName) break;
        }
      }
      if (!authorName)
        authorName = metaContent(["author"]).find((v) => v.trim()) ?? "";
      if (!authorName) {
        const link = view.elements.find(
          (e) => e.tagName === "a" && hasToken(e, "rel", "author"),
        );
        authorName = link ? textOf(link) : "";
      }
      if (!authorName) {
        const holder = view.elements.find(
          (e) => attrOf(e, "itemprop") === "author",
        );
        if (holder) {
          const named = view.elements.find(
            (e) => attrOf(e, "itemprop") === "name" && isInside(e, holder),
          );
          authorName = textOf(named ?? holder);
        }
      }

      const published: number[] = [];
      const modified: number[] = [];
      const take = (target: number[], value: unknown) => {
        const time = validDate(value);
        if (time !== null) target.push(time);
      };
      for (const node of nodes) {
        take(published, node.datePublished);
        take(modified, node.dateModified);
      }
      metaContent(["article:published_time", "date", "dc.date.issued"]).forEach(
        (v) => take(published, v),
      );
      metaContent([
        "article:modified_time",
        "og:updated_time",
        "last-modified",
      ]).forEach((v) => take(modified, v));
      for (const element of view.elements) {
        if (element.tagName !== "time") continue;
        const value = attrOf(element, "datetime");
        if (
          hasToken(element, "itemprop", "datepublished") ||
          ["published", "entry-date"].some((t) => hasToken(element, "class", t))
        ) {
          take(published, value);
        }
        if (
          hasToken(element, "itemprop", "datemodified") ||
          ["updated", "modified"].some((t) => hasToken(element, "class", t))
        ) {
          take(modified, value);
        }
      }

      let authorPageLinked = false;
      for (const element of view.elements) {
        if (element.tagName !== "a") continue;
        const href = attrOf(element, "href")?.trim();
        if (!href || href.startsWith("#")) continue;
        if (!view.resolve(href)?.internal) continue;
        if (
          hasToken(element, "rel", "author") ||
          authorFromAncestors(element)
        ) {
          authorPageLinked = true;
          break;
        }
      }

      let imprintLinked = false;
      let contactLinked = false;
      let aboutLinked = false;
      for (const link of view.signals.links) {
        if (!link.internal) continue;
        let path: string;
        try {
          path = decodeURIComponent(new URL(link.target).pathname);
        } catch {
          continue;
        }
        if (path === "/" || path === "") continue;
        const probe = (pattern: RegExp) =>
          pattern.test(path) || pattern.test(link.anchor);
        imprintLinked ||= probe(IMPRINT);
        contactLinked ||= probe(CONTACT);
        aboutLinked ||= isAboutLink(path, link.anchor);
      }

      let reviewCount = 0;
      let ratingValue: number | null = null;
      const noteRating = (rating: JsonLdNode) => {
        const count =
          numberOf(rating.reviewCount) ?? numberOf(rating.ratingCount) ?? 0;
        if (count > reviewCount) {
          reviewCount = count;
          ratingValue = numberOf(rating.ratingValue);
        }
      };
      for (const node of nodes) {
        if (typesOf(node).includes("AggregateRating")) noteRating(node);
        if (isObject(node.aggregateRating)) noteRating(node.aggregateRating);
        if (Array.isArray(node.review)) {
          const length = node.review.filter(isObject).length;
          if (length > reviewCount) {
            reviewCount = length;
            ratingValue = null;
          }
        }
      }

      const sources = new Set<string>();
      for (const anchor of contentAnchors) {
        const href = attrOf(anchor, "href")?.trim();
        if (!href || href.startsWith("#")) continue;
        const target = view.resolve(href);
        if (!target || target.internal) continue;
        const host = target.url.hostname.toLowerCase();
        if (
          isSocial(host, target.url.pathname) ||
          SHARE_LINK.test(target.url.href)
        )
          continue;
        sources.add(`${host}${target.url.pathname}`);
        if (sources.size >= SOURCES_MAX) break;
      }

      const iso = (time: number) => new Date(time).toISOString();
      return {
        authorName: clean(authorName),
        authorPageLinked,
        datePublished: published.length ? iso(Math.min(...published)) : "",
        dateModified: modified.length ? iso(Math.max(...modified)) : "",
        aboutLinked,
        imprintLinked,
        contactLinked,
        reviews: {
          count: reviewCount,
          ratingValue: reviewCount > 0 ? ratingValue : null,
        },
        structuredDataTypes: view.signals.structuredData?.types ?? [],
        externalSources: sources.size,
      };
    },
  };
}

function isInside(element: Element, ancestor: Element): boolean {
  let node: Node | null = parentOf(element);
  while (node) {
    if (node === ancestor) return true;
    node = parentOf(node);
  }
  return false;
}
