/**
 * Bing reports crawl issues of a URL as one integer of flags. The meaning of
 * the bits is not confirmed by Bing's documentation: the table lists the bits
 * that line up with the crawl statistics columns, and every other bit decodes
 * to `unknown` with its number, so nothing is guessed.
 */

export type BingIssueKey =
  | "redirect301"
  | "redirect302"
  | "clientError4xx"
  | "serverError5xx"
  | "blockedByRobots"
  | "malware";

export type BingIssueFlag = { bit: number; key: BingIssueKey };

export const BING_ISSUE_FLAGS: readonly BingIssueFlag[] = [
  { bit: 1, key: "redirect301" },
  { bit: 2, key: "redirect302" },
  { bit: 4, key: "clientError4xx" },
  { bit: 8, key: "serverError5xx" },
  { bit: 16, key: "blockedByRobots" },
  { bit: 32, key: "malware" },
];

export type DecodedBingIssue =
  { bit: number; key: BingIssueKey } | { bit: number; key: "unknown" };

const MAX_BIT = 30;

/** The flags set in `flags`, lowest bit first. Unmapped bits come out as `unknown`. */
export function decodeBingIssueFlags(
  flags: number | null | undefined,
): DecodedBingIssue[] {
  if (!flags || !Number.isInteger(flags) || flags <= 0) return [];
  const known = new Map(BING_ISSUE_FLAGS.map((flag) => [flag.bit, flag.key]));
  const decoded: DecodedBingIssue[] = [];
  for (let shift = 0; shift <= MAX_BIT; shift += 1) {
    const bit = 2 ** shift;
    if ((flags & bit) === 0) continue;
    const key = known.get(bit);
    decoded.push(key ? { bit, key } : { bit, key: "unknown" });
  }
  return decoded;
}

/** The bit for a known issue key, for the flag filter of the list. */
export function bingIssueBit(key: BingIssueKey): number {
  return BING_ISSUE_FLAGS.find((flag) => flag.key === key)!.bit;
}

export function isBingIssueKey(value: string): value is BingIssueKey {
  return BING_ISSUE_FLAGS.some((flag) => flag.key === value);
}
