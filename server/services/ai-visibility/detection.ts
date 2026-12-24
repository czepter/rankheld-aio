import { domainToUnicode } from "node:url";

import { comparableDomain } from "#server/workers/lib/serp/dataforseo";

/**
 * Whether an answer names the brand or links the project's domain. Pure.
 */

export type BrandTerms = {
  brandName: string;
  brandVariants: readonly string[];
  /** The project's domain without `www.` (`projectDomain`). */
  domain: string;
};

const WORD = String.raw`\p{L}\p{N}\p{M}`;

function normalize(value: string): string {
  return value.normalize("NFC").toLowerCase();
}

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\/-]/g, (char) =>
    // `-` and `/` must not be escaped under the `u` flag.
    char === "-" || char === "/" ? char : `\\${char}`,
  );
}

/** A term as a pattern; any run of white space stands for any other. */
function pattern(term: string): string {
  return normalize(term)
    .trim()
    .split(/\s+/)
    .map(escape)
    .join(String.raw`\s+`);
}

function appears(text: string, source: string): boolean {
  return new RegExp(source, "u").test(text);
}

export function isMentioned(text: string, terms: BrandTerms): boolean {
  const haystack = normalize(text);
  const names = [terms.brandName, ...terms.brandVariants].filter((name) =>
    name.trim(),
  );
  if (
    names.some((name) =>
      appears(haystack, `(?<![${WORD}])${pattern(name)}(?![${WORD}])`),
    )
  ) {
    return true;
  }
  if (!terms.domain) return false;
  // A domain is only whole when no further label follows: `example.de.evil.com`
  // is another host. A subdomain in front (`shop.example.de`) is ours.
  return [terms.domain, domainToUnicode(terms.domain)].some(
    (domain) =>
      domain !== "" &&
      appears(
        haystack,
        `(?<![${WORD}-])${pattern(domain)}(?![${WORD}-]|\\.[${WORD}])`,
      ),
  );
}

function hostOf(url: string): string | null {
  try {
    return comparableDomain(new URL(url).hostname.replace(/\.$/, ""));
  } catch {
    return null;
  }
}

/** Some URL points at the domain or a subdomain of it. */
export function isLinked(urls: readonly string[], domain: string): boolean {
  const own = comparableDomain(domain);
  if (!own) return false;
  return urls.some((url) => {
    const host = hostOf(url);
    return host !== null && (host === own || host.endsWith(`.${own}`));
  });
}
