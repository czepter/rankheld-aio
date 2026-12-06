/** Looks up a message of a locale file outside the client's i18n. */
export type Translate = (
  key: string,
  params?: Record<string, string | number>,
) => string;

export function translator(messages: object): Translate {
  return (key, params = {}) => {
    let found: unknown = messages;
    for (const part of key.split(".")) {
      found = (found as Record<string, unknown> | undefined)?.[part];
    }
    if (typeof found !== "string") return key;
    return found.replace(/\{(\w+)\}/g, (all, name: string) =>
      name in params ? String(params[name]) : all,
    );
  };
}
