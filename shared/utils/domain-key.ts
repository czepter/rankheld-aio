/**
 * A linking domain as the provider is asked for it (RANKH-55): lower case, in
 * its ASCII form (international names become `xn--` names), without a trailing
 * dot. A leading `www.` stays: it is part of the name the provider holds.
 * Null for anything that is not a bare host name.
 *
 * Pure, so the UI and the server compare domains the same way: `Müller.de` and
 * `xn--mller-kva.de` are one domain on both sides.
 */
export function domainKeyOf(input: string | null | undefined): string | null {
  const typed = (input ?? "").trim();
  if (typed === "" || typed.length > 253) return null;
  // A host only: no scheme, path, port, login, query or space.
  if (/[\s/@?#:\\[\]]/.test(typed)) return null;
  try {
    const host = new URL(`https://${typed}`).hostname.replace(/\.$/, "");
    return host === "" ? null : host.toLowerCase();
  } catch {
    return null;
  }
}
