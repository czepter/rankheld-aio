/* The app's locale as the formatters of `Intl` want it. */

export const localeTag = (locale: string) =>
  locale.startsWith("en") ? "en-GB" : "de-DE";

/** German sets a space before the percent sign, English does not. */
export const percentSign = (locale: string) =>
  locale.startsWith("en") ? "%" : " %";
