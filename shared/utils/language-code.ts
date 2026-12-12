/**
 * Language codes as the data provider writes them: `de`, `en`, `zh-TW`. The
 * case is part of the code (`zh-TW` is not `zh-tw` to the provider), so a code
 * is never lower-cased; it is only brought to the provider's spelling.
 *
 * Primary subtag lower case, a two-letter region upper case (`TW`), a
 * four-letter script title case (`Hant`); `_` is read as `-` (`pt_br`).
 */
export function canonicalLanguageCode(code: string): string {
  return code
    .trim()
    .split(/[-_]/)
    .map((part, index) => {
      if (index === 0) return part.toLowerCase();
      if (part.length === 2) return part.toUpperCase();
      if (part.length === 4) {
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      }
      return part;
    })
    .join("-");
}

/** Whether two codes name the same language, whatever their case. */
export function sameLanguageCode(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
