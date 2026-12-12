/**
 * Messages of analytics errors a user can read. Services throw English text as
 * `ServiceError.message` and carry both translations in `data.messages`, so the
 * adapter or the UI shows the one for the user's locale.
 */
export const ANALYTICS_MESSAGES = {
  quotaExceeded: {
    en: "Analytics quota reached, please try again later",
    de: "Analytics-Kontingent erreicht, bitte später erneut",
  },
  rateLimited: {
    en: "Too many analytics requests, please try again in a few minutes",
    de: "Zu viele Analytics-Anfragen, bitte in einigen Minuten erneut",
  },
} as const;

export type AnalyticsMessageKey = keyof typeof ANALYTICS_MESSAGES;

/** `ServiceError` data for a message: its code plus both translations. */
export function analyticsMessageData(
  key: AnalyticsMessageKey,
  code: string,
): { code: string; messages: { en: string; de: string } } {
  return { code, messages: { ...ANALYTICS_MESSAGES[key] } };
}
