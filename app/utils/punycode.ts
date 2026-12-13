/*
 * Domains come back from result pages in their ASCII form (`xn--mller-kva.de`).
 * For display only: decoded after RFC 3492, anything that does not decode stays
 * as it is.
 */
const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 128;

function digitOf(code: number): number {
  if (code >= 48 && code <= 57) return code - 22;
  if (code >= 65 && code <= 90) return code - 65;
  if (code >= 97 && code <= 122) return code - 97;
  return BASE;
}

function adapt(delta: number, points: number, first: boolean): number {
  let d = first ? Math.floor(delta / DAMP) : delta >> 1;
  d += Math.floor(d / points);
  let k = 0;
  while (d > ((BASE - T_MIN) * T_MAX) >> 1) {
    d = Math.floor(d / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * d) / (d + SKEW));
}

function decodeLabel(input: string): string | null {
  const dash = input.lastIndexOf("-");
  const output = [...input.slice(0, Math.max(0, dash))].map((c) =>
    c.codePointAt(0)!,
  );
  let n = INITIAL_N;
  let i = 0;
  let bias = INITIAL_BIAS;
  let at = dash < 0 ? 0 : dash + 1;
  while (at < input.length) {
    const before = i;
    let weight = 1;
    for (let k = BASE; ; k += BASE) {
      const digit = digitOf(input.charCodeAt(at++));
      if (digit >= BASE) return null;
      i += digit * weight;
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (digit < t) break;
      weight *= BASE - t;
      if (at >= input.length) return null;
    }
    const length = output.length + 1;
    bias = adapt(i - before, length, before === 0);
    n += Math.floor(i / length);
    i %= length;
    if (n > 0x10ffff) return null;
    output.splice(i++, 0, n);
  }
  return String.fromCodePoint(...output);
}

/** `xn--fotograf-mnchen-xyz.de` as it reads; works on a host or a whole URL. */
export function decodeDomain(value: string): string {
  return value.replace(
    /(^|[./@])xn--([a-z0-9-]+)/gi,
    (match, lead: string, label: string) => {
      const decoded = decodeLabel(label.toLowerCase());
      return decoded === null ? match : `${lead}${decoded}`;
    },
  );
}
