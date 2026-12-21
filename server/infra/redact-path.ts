/*
 * An invitation token travels in the path of the invitation page and of its
 * preview, and it is a credential: it must not reach a log line.
 */
const INVITATION_PATH =
  /^((?:\/en)?\/invite|\/api\/invitations)\/(?!accept(?:$|\/))[^/]+/;

export function redactPath(path: string): string {
  return path.replace(INVITATION_PATH, "$1/[token]");
}
