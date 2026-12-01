import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `useAsyncData` runs its handler during server rendering too, and a plain
 * `$fetch` there sends no cookie: the API answers 401, the default value stays,
 * and the page says there is nothing. That happened on the notes page, the sync
 * settings and the DataForSEO admin page. (`useFetch` forwards the cookie by
 * itself and is not checked.)
 */
const FORWARDS = /[Hh]eaders|fetchOptions|FetchOptions|useRequestFetch/;

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(vue|ts)$/.test(entry) && !/\.test\.ts$/.test(entry)
      ? [path]
      : [];
  });

/** The argument text of every `useAsyncData(...)` call, brackets matched. */
function asyncDataCalls(source: string) {
  const calls: Array<{ line: number; body: string }> = [];
  const start = /\buse(?:Lazy)?AsyncData\s*(?:<[^()]*?>)?\s*\(/g;

  for (const match of source.matchAll(start)) {
    let depth = 1;
    let end = match.index + match[0].length;
    while (end < source.length && depth > 0) {
      if (source[end] === "(") depth += 1;
      if (source[end] === ")") depth -= 1;
      end += 1;
    }
    calls.push({
      line: source.slice(0, match.index).split("\n").length,
      body: source.slice(match.index + match[0].length, end),
    });
  }

  return calls;
}

describe("server-side requests carry the session cookie", () => {
  const calls = sources("app").flatMap((path) =>
    asyncDataCalls(readFileSync(path, "utf8")).map((call) => ({
      ...call,
      path,
    })),
  );

  it("finds the calls it is meant to check", () => {
    expect(
      calls.filter((call) => call.body.includes("$fetch")).length,
    ).toBeGreaterThan(30);
  });

  it("forwards it in every useAsyncData that calls $fetch", () => {
    const offenders = calls
      .filter((call) => /\$fetch\b|[Ff]etch</.test(call.body))
      .filter(
        (call) =>
          !FORWARDS.test(call.body) && !call.body.includes("server: false"),
      )
      .map((call) => `${call.path}:${call.line}`);

    expect(offenders).toEqual([]);
  });
});
