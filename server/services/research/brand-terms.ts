import { domainToUnicode } from "node:url";

import { parse } from "tldts";

import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

/** Shorter names are no brand: `a.de` would hide every keyword with an "a". */
export const MIN_BRAND_TERM_LENGTH = 3;

/**
 * The name of a domain as people type it: the label in front of the public
 * suffix, in Unicode (`xn--bcher-kva.de` gives `bücher`). `shop.rivale.de` is
 * `rivale` and `rivale.co.uk` is `rivale`. Null when the name is shorter than
 * `MIN_BRAND_TERM_LENGTH` or the host has no registrable name.
 */
export function brandLabel(host: string): string | null {
  const parsed = parse(host.trim().toLowerCase());
  const name = parsed.domainWithoutSuffix;
  if (!name) return null;
  const label = normalizeSerpKeyword(domainToUnicode(name) || name);
  return label.length >= MIN_BRAND_TERM_LENGTH ? label : null;
}

/** The brand terms of several domains: distinct, in order, at most `max`. */
export function brandLabels(hosts: readonly string[], max: number): string[] {
  const labels: string[] = [];
  for (const host of hosts) {
    const label = brandLabel(host);
    if (label !== null && !labels.includes(label)) labels.push(label);
    if (labels.length >= max) break;
  }
  return labels;
}
