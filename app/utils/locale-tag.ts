/* The app's locale as the formatters of `Intl` want it. */

export const localeTag = (locale: string) =>
  locale.startsWith("en") ? "en-GB" : "de-DE";

/** A number in the language's format; German unless a locale is passed. */
export function localeNumber(options: Intl.NumberFormatOptions) {
  const de = new Intl.NumberFormat("de-DE", options);
  const en = new Intl.NumberFormat("en-GB", options);
  return (value: number, locale = "de") =>
    (localeTag(locale) === "de-DE" ? de : en).format(value);
}

/** A date in the language's format, as `localeNumber` does it for numbers. */
export function localeDate(options: Intl.DateTimeFormatOptions) {
  const de = new Intl.DateTimeFormat("de-DE", options);
  const en = new Intl.DateTimeFormat("en-GB", options);
  return (date: Date, locale = "de") =>
    (localeTag(locale) === "de-DE" ? de : en).format(date);
}

/** German sets a space before the percent sign, English does not. */
export const percentSign = (locale: string) =>
  locale.startsWith("en") ? "%" : " %";
