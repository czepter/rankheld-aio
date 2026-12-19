/** Postgres allows 65,535 bound parameters per statement; stay well below. */
const PARAMETER_BUDGET = 60_000;

/** Splits `rows` so one INSERT stays under the bound-parameter limit. */
export function chunkForInsert<T>(
  rows: readonly T[],
  parametersPerRow: number,
): T[][] {
  const perChunk = Math.max(
    1,
    Math.floor(PARAMETER_BUDGET / Math.max(1, parametersPerRow)),
  );
  const chunks: T[][] = [];
  for (let start = 0; start < rows.length; start += perChunk) {
    chunks.push(rows.slice(start, start + perChunk));
  }
  return chunks;
}

/** Escapes LIKE wildcards so a search term matches literally. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}
