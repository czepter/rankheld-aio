/*
 * An invitation token travels in the path of the invitation page and of its
 * preview, and it is a credential: it must not reach a log line or the error
 * tracker. It also shows up inside full URLs and, percent-encoded once or
 * twice, inside query strings such as `callbackURL`.
 */
const SLASH = String.raw`(?:/|%(?:25)?2F)`;
const INVITATION_PATH = new RegExp(
  `((?:${SLASH}invite|${SLASH}api${SLASH}invitations)${SLASH})(?!accept(?![\\w-]))[\\w-]+`,
  "gi",
);

/*
 * A share link's token is a credential too: `/s/<token>`, `/en/s/<token>` and
 * `/api/share/<token>`. `/s/` alone is too common a segment to blank whatever
 * follows, so there only a segment of token length (43 characters) counts.
 * A rewritten link may carry `-` and `_` percent-encoded.
 */
const TOKEN_CHAR = String.raw`(?:[\w-]|%(?:25)*(?:2D|5F))`;
const SHARE_API_PATH = new RegExp(
  `(${SLASH}api${SLASH}share${SLASH})${TOKEN_CHAR}+`,
  "gi",
);
const SHARE_PAGE_PATH = new RegExp(
  `(${SLASH}s${SLASH})${TOKEN_CHAR}{32,}`,
  "gi",
);

/*
 * An account invitation sits in the fragment (`/register#invite=<token>`),
 * which never reaches a server. This covers a link somebody rewrote.
 */
const INVITE_PARAM = new RegExp(
  `(invite(?:=|%(?:25)*3D))${TOKEN_CHAR}{43,}`,
  "gi",
);

/** Takes a path, a URL or any text that holds one. */
export function redactPath(text: string): string {
  return text
    .replace(INVITATION_PATH, "$1[token]")
    .replace(SHARE_API_PATH, "$1[token]")
    .replace(SHARE_PAGE_PATH, "$1[token]")
    .replace(INVITE_PARAM, "$1[token]");
}

const MAX_DEPTH = 4;

function redactValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return redactPath(value);
  if (depth >= MAX_DEPTH || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1));
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, redactValue(v, depth + 1)]),
  );
}

/**
 * A copy of an error that is safe to log: the original stays untouched, so the
 * response Nuxt renders from it is not changed.
 *
 * Nuxt's 404 for an address no page matches carries that address in
 * `message`, `statusMessage`, `stack` and `data.path`, and the request log
 * line redacts only its own `path` field. Strings are redacted wherever they
 * sit in the error, in `cause` and in plain objects up to four levels deep.
 */
export function redactError(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error)) return redactValue(error, depth);

  const copy = Object.create(Object.getPrototypeOf(error)) as Error;
  for (const key of Reflect.ownKeys(error)) {
    const descriptor = Object.getOwnPropertyDescriptor(error, key);
    if (!descriptor) continue;
    // V8 (Node 21+) installs `stack` as an accessor that reads from the
    // object it was created on; copied over, it returns undefined. Read it
    // here and keep the string.
    if (descriptor.get && key === "stack") {
      Object.defineProperty(copy, key, {
        value: redactValue(Reflect.get(error, key), 1),
        writable: true,
        configurable: true,
        enumerable: descriptor.enumerable,
      });
      continue;
    }
    if ("value" in descriptor) {
      descriptor.value =
        key === "cause" && depth < MAX_DEPTH
          ? redactError(descriptor.value, depth + 1)
          : redactValue(descriptor.value, 1);
    }
    Object.defineProperty(copy, key, descriptor);
  }
  return copy;
}
