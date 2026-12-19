/** Looks up a message of a locale file outside the client's i18n. Same call
    shape as vue-i18n's `t`: named values, then a count that picks the form of a
    message written "one | many". */
export type Translate = (
  key: string,
  named?: Record<string, unknown>,
  plural?: number,
) => string;

/* vue-i18n's default rule: two forms are singular and plural, three are none,
   one and many. */
function pluralForm(forms: string[], count: number): string {
  if (forms.length === 2) return forms[count === 1 ? 0 : 1]!;
  const index = count === 0 ? 0 : count === 1 ? 1 : 2;
  return forms[Math.min(index, forms.length - 1)]!;
}

export function translator(messages: object): Translate {
  return (key, named = {}, plural) => {
    let found: unknown = messages;
    for (const part of key.split(".")) {
      found = (found as Record<string, unknown> | undefined)?.[part];
    }
    if (typeof found !== "string") return key;
    const params: Record<string, unknown> =
      plural === undefined ? named : { count: plural, n: plural, ...named };
    const text =
      plural !== undefined && found.includes("|")
        ? pluralForm(
            found.split("|").map((form) => form.trim()),
            plural,
          )
        : found;
    return text.replace(/\{(\w+)\}/g, (all, name: string) =>
      name in params ? String(params[name]) : all,
    );
  };
}
