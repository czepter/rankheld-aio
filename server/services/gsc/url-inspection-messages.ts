/** What a target's result says, English; the UI words `key` itself. */
export const MESSAGES = {
  quotaDay: {
    key: "urlInspection.quotaDay",
    text: "Google's daily quota for this property is used up. New inspections are possible again tomorrow.",
  },
  quotaMinute: {
    key: "urlInspection.quotaMinute",
    text: "Google's per-minute quota for this property is used up. Try again in a minute.",
  },
  reauth: {
    key: "urlInspection.reauthRequired",
    text: "Google Search Console needs to be reconnected.",
  },
  outside: {
    key: "urlInspection.outsideProperty",
    text: "This address is not part of the connected Search Console property.",
  },
  unknownPage: {
    key: "urlInspection.unknownPage",
    text: "This address is not a page of the project.",
  },
  failed: {
    key: "urlInspection.failed",
    text: "Google could not inspect this address.",
  },
  permission: {
    key: "urlInspection.permissionDenied",
    text: "Google denied access to this property. Check that the connected account still has access to it in Search Console.",
  },
  timeout: {
    key: "urlInspection.timeout",
    text: "Google did not answer in time. Try again later.",
  },
} as const;

/** The `messageKey`s of a result; the UI words them in `urlInspection.*`. */
export const INSPECTION_MESSAGE_KEYS: readonly string[] = Object.values(
  MESSAGES,
).map((message) => message.key);
