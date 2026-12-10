import type { Translate } from "./messages";

/** `missing:offers.price` becomes `missing_offers_price`, a flat i18n key. */
export const structuredDataMessageKey = (code: string) =>
  `audit.structuredData.messages.${code.replace(/[:.]/g, "_")}`;

/** The text of a message code, or the code itself when none is written. */
export function structuredDataMessage(code: string, t: Translate): string {
  const key = structuredDataMessageKey(code);
  const text = t(key);
  return text === key ? code : text;
}
