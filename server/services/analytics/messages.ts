/**
 * Messages of analytics errors a user can read. Services throw English text as
 * `ServiceError.message` and carry both translations in `data.messages`, so the
 * adapter or the UI shows the one for the user's locale. `{source}` is the
 * product name of the source, `{host}` a redirect target.
 */
export const ANALYTICS_MESSAGES = {
  connectDisabled: {
    en: "Analytics cannot be connected during the closed test",
    de: "Analytics lässt sich im geschlossenen Test nicht verbinden",
  },
  quotaExceeded: {
    en: "Analytics quota reached, please try again later",
    de: "Analytics-Kontingent erreicht, bitte später erneut",
  },
  rateLimited: {
    en: "Too many analytics requests, please try again in a few minutes",
    de: "Zu viele Analytics-Anfragen, bitte in einigen Minuten erneut",
  },
  tokenInvalid: {
    en: "{source} refused this token. Check that it is complete and may read the site.",
    de: "{source} hat diesen Token abgelehnt. Prüfe, ob er vollständig ist und die Website lesen darf.",
  },
  reauthRequired: {
    en: "The {source} token no longer works. Enter a new one.",
    de: "Der {source}-Token funktioniert nicht mehr. Trage einen neuen ein.",
  },
  siteNotAccessible: {
    en: "This token has no access to that site in {source}",
    de: "Dieser Token hat in {source} keinen Zugriff auf diese Website",
  },
  planRequired: {
    en: "Your {source} plan does not include API access",
    de: "Dein {source}-Tarif enthält keinen API-Zugriff",
  },
  versionUnsupported: {
    en: "This {source} installation is too old: API keys need a newer version",
    de: "Diese {source}-Installation ist zu alt: API-Schlüssel brauchen eine neuere Version",
  },
  baseUrlRedirects: {
    en: "This address redirects to {host}. Enter that address instead.",
    de: "Diese Adresse leitet auf {host} weiter. Trage stattdessen diese Adresse ein.",
  },
  baseUrlNotAllowed: {
    en: "This address cannot be used. It must be an https address that is reachable from the internet.",
    de: "Diese Adresse kann nicht verwendet werden. Sie muss eine aus dem Internet erreichbare https-Adresse sein.",
  },
  unreachable: {
    en: "{source} could not be reached at this address",
    de: "{source} ist unter dieser Adresse nicht erreichbar",
  },
  requestFailed: {
    en: "{source} did not answer the request as expected",
    de: "{source} hat die Anfrage nicht wie erwartet beantwortet",
  },
  timeZoneRequired: {
    en: "Choose the time zone of this website",
    de: "Wähle die Zeitzone dieser Website",
  },
  timeZoneReplacesData: {
    en: "Another time zone replaces the stored analytics days, which are fetched again",
    de: "Eine andere Zeitzone ersetzt die gespeicherten Analytics-Tage, sie werden neu geholt",
  },
  siteRequired: {
    en: "Enter the site as it is set up in {source}",
    de: "Gib die Website so ein, wie sie in {source} angelegt ist",
  },
  siteInvalid: {
    en: "This is not a valid site for {source}",
    de: "Das ist keine gültige Website für {source}",
  },
  reportNotSupported: {
    en: "{source} has no such report. Available are the organic summary and the landing pages.",
    de: "Für {source} gibt es diesen Bericht nicht. Verfügbar sind die organische Übersicht und die Landingpages.",
  },
  tokenStorageNotConfigured: {
    en: "This installation cannot store tokens: no encryption key is set",
    de: "Diese Installation kann keine Tokens speichern: Es ist kein Schlüssel gesetzt",
  },
} as const;

export type AnalyticsMessageKey = keyof typeof ANALYTICS_MESSAGES;

export type AnalyticsMessageValues = { source?: string; host?: string };

function fill(text: string, values: AnalyticsMessageValues): string {
  return text.replace(
    /\{(source|host)\}/g,
    (match, key: keyof AnalyticsMessageValues) => values[key] ?? match,
  );
}

/** `ServiceError` data for a message: its code plus both translations. */
export function analyticsMessageData(
  key: AnalyticsMessageKey,
  code: string,
  values: AnalyticsMessageValues = {},
): { code: string; messages: { en: string; de: string } } {
  const { en, de } = ANALYTICS_MESSAGES[key];
  return { code, messages: { en: fill(en, values), de: fill(de, values) } };
}
