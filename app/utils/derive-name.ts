// Derives a human display name from an email address.
//
// Registration only asks for email + password, but Better Auth still requires
// a `name`. We synthesise one from the local-part: split on common separators
// (`. _ + -`), title-case each token, join with spaces. Falls back to the raw
// local-part, then the full email, so the result is never empty.
//
// Examples: "chr.zepter@gmail.com" -> "Chr Zepter", "bob@x.com" -> "Bob".
export function deriveName(email: string): string {
  const local = email.split("@")[0] ?? "";
  const tokens = local
    .split(/[._+-]+/)
    .filter(Boolean)
    .map(
      (token) => token.charAt(0).toUpperCase() + token.slice(1).toLowerCase(),
    );

  return tokens.join(" ") || local || email;
}
