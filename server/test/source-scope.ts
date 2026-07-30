/**
 * Helpers for source-grep tests that need to pin a *call site* rather than
 * the mere presence of a name somewhere in a file.
 *
 * This codebase has now found nine tests of the shape
 * `expect(src).toContain("someName")` where `someName` was also present for
 * an unrelated reason — a type annotation, an import line, a stale doc
 * comment, a second function in the same file — so the assertion could not
 * fail even with the behaviour it named deleted. `extractFnBody` was already
 * being used correctly in two places to avoid exactly that; it lived as two
 * copy-pasted private functions, which is how the other seven never got it.
 *
 * A source-grep test is only worth writing if you have watched it fail with
 * the target perturbed. Scoping is what makes that possible.
 */

/**
 * Slices a named function's body out of `src`, from its signature to the
 * first line that is exactly `}` at column 0.
 *
 * Throws rather than returning "" on a miss: a helper that silently returned
 * an empty string would turn every `expect(body).not.toContain(...)` into a
 * tautology of its own, and a renamed function would look like a pass.
 */
export function extractFnBody(src: string, exportSignature: string): string {
  const start = src.indexOf(exportSignature);
  if (start === -1) {
    throw new Error(
      `extractFnBody: no function matching ${JSON.stringify(exportSignature)}. ` +
        `It was probably renamed — repoint the assertion rather than deleting it.`,
    );
  }
  const end = src.indexOf("\n}", start);
  if (end === -1) {
    throw new Error(
      `extractFnBody: no closing brace after ${JSON.stringify(exportSignature)}.`,
    );
  }
  return src.slice(start, end);
}

/**
 * Slices the argument list of the first call to `callee` out of `src`,
 * balancing parentheses so nested calls and object literals survive intact.
 *
 * Use this when the guarantee is "X is passed to Y", which a file-wide
 * `toContain("X")` cannot express — X is usually also in the type annotation
 * or the destructuring right above the call.
 *
 * `callee` should include the opening paren, e.g. `"updateTrackedKeyword("`.
 */
export function extractCallArgs(src: string, callee: string): string {
  const start = src.indexOf(callee);
  if (start === -1) {
    throw new Error(
      `extractCallArgs: no call to ${JSON.stringify(callee)} found. ` +
        `It was probably renamed — repoint the assertion rather than deleting it.`,
    );
  }

  const open = start + callee.length - 1;
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const char = src[i];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }

  throw new Error(
    `extractCallArgs: unbalanced parentheses after ${JSON.stringify(callee)}.`,
  );
}
