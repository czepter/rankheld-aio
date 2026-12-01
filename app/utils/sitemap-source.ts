/* The report marks a sitemap that was entered by hand with a German word. It
   is the app's own value, not a name, so it is shown in the app's language. */
const ENTERED = "Eingetragen";

export const sitemapSourceLabel = (
  t: (key: string) => string,
  source: string | null | undefined,
) =>
  !source || source === ENTERED ? t("detail.sitemap.sourceEntered") : source;
