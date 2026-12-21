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

/** Takes a path, a URL or any text that holds one. */
export function redactPath(text: string): string {
  return text.replace(INVITATION_PATH, "$1[token]");
}
