import type {
  ComparisonHeading,
  MissingSection,
} from "~~/shared/types/page-comparison";

import { headingsMatch, wordsBesidesKeyword } from "./paa-match";

export function missingSections(
  own: ComparisonHeading[],
  rivals: { slot: 1 | 2; outline: ComparisonHeading[] }[],
  limit = 12,
  keyword = "",
): MissingSection[] {
  const [first, ...others] = rivals;
  if (!first) return [];
  const found: MissingSection[] = [];
  // The own H1 names the page; it does not stand in for a section.
  const ownSections = own.filter((heading) => heading.level >= 2);
  const same = (a: string, b: string) => headingsMatch(a, b, keyword);
  for (const heading of first.outline) {
    if (heading.level < 2 || heading.level > 3 || !heading.text) continue;
    // A heading made only of the keyword names the page, not a section.
    if (keyword && wordsBesidesKeyword(heading.text, keyword).length === 0)
      continue;
    const everyRivalHasIt = others.every((rival) =>
      rival.outline.some((other) => same(heading.text, other.text)),
    );
    if (!everyRivalHasIt) continue;
    if (ownSections.some((mine) => same(heading.text, mine.text))) continue;
    if (found.some((entry) => same(heading.text, entry.text))) continue;
    found.push({ text: heading.text, rivalSlots: rivals.map((r) => r.slot) });
    if (found.length >= limit) break;
  }
  return found;
}
