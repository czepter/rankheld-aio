/**
 * Postgres `jsonb` cannot store the NUL character (`\u0000`) or a lone UTF-16
 * surrogate, in a string or in an object key. Provider answers carry text from
 * third-party pages and sometimes contain either, which made the whole write
 * fail. This returns an equal value without them: NUL is dropped, a lone
 * surrogate becomes U+FFFD. Everything else, including valid emoji (a surrogate
 * pair), is kept as it is.
 */
export function toJsonbSafe<T>(value: T): T {
  return clean(value) as T;
}

// Built from escapes so this source file holds no NUL or lone surrogate itself.
const NUL = new RegExp(String.fromCharCode(0), "g");
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function cleanString(text: string): string {
  return text.replace(NUL, "").replace(LONE_SURROGATE, "�");
}

function clean(value: unknown): unknown {
  if (typeof value === "string") return cleanString(value);
  if (Array.isArray(value)) return value.map(clean);
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      result[cleanString(key)] = clean(child);
    }
    return result;
  }
  return value;
}
