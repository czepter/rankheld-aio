/* Test-only: the app's locale files behind the real vue-i18n, so a test reads
   the same text and the same plural choice as the page. */
import { createRequire } from "node:module";
import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";

/* vue-i18n is a dependency of the Nuxt module only, so it is found from there. */
const require = createRequire(import.meta.url);
const { createI18n } = createRequire(require.resolve("@nuxtjs/i18n"))(
  "vue-i18n",
) as {
  createI18n: (options: object) => {
    global: { t: (...args: unknown[]) => string };
  };
};

export function localeT(locale: "de" | "en") {
  const { global } = createI18n({
    legacy: false,
    locale,
    messages: { de, en },
  });
  return (
    key: string,
    named?: Record<string, string | number>,
    plural?: number,
  ): string => {
    if (plural !== undefined) return global.t(key, named, plural);
    return named ? global.t(key, named) : global.t(key);
  };
}

export const germanT = localeT("de");
export const englishT = localeT("en");
