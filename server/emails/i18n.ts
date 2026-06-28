// Email-specific string bundle. Kept separate from the user-facing
// @nuxtjs/i18n bundle because emails render server-side without the i18n
// composable. Add new templates here in lockstep with the Vue template files.

export type EmailLocale = "de" | "en";

export const emailStrings = {
  de: {
    common: {
      hi: "Hallo {name}",
      ignoreIfNotYou:
        "Falls du das nicht warst, kannst du diese E-Mail ignorieren.",
      regards: "Viele Grüße",
      teamSignoff: "Dein Team",
    },
    verifyEmail: {
      subject: "Bitte bestätige deine E-Mail-Adresse",
      heading: "E-Mail bestätigen",
      intro:
        "Klicke auf den Button unten, um deine E-Mail-Adresse zu bestätigen.",
      cta: "E-Mail bestätigen",
      expires: "Dieser Link läuft in {hours} Stunden ab.",
    },
    passwordReset: {
      subject: "Passwort zurücksetzen",
      heading: "Passwort zurücksetzen",
      intro: "Klicke auf den Button unten, um ein neues Passwort zu vergeben.",
      cta: "Passwort zurücksetzen",
      expires: "Dieser Link läuft in {hours} Stunden ab.",
    },
    welcome: {
      subject: "Willkommen!",
      heading: "Willkommen an Bord, {name}!",
      intro:
        "Deine E-Mail-Adresse wurde bestätigt. Du kannst dich jetzt jederzeit anmelden.",
      cta: "Zur Anmeldung",
    },
    emailChange: {
      subject: "Bestätige deine neue E-Mail-Adresse",
      heading: "Neue E-Mail-Adresse bestätigen",
      intro:
        "Du hast angefragt, deine E-Mail von {oldEmail} auf {newEmail} zu ändern. Bestätige die neue Adresse durch Klick auf den Button.",
      cta: "Neue E-Mail bestätigen",
      expires: "Dieser Link läuft in {hours} Stunden ab.",
    },
    gscAuthExpired: {
      subject: "Google Search Console Verbindung erneuern",
      heading: "Google Search Console neu verbinden",
      intro:
        "Die Google Search Console Verbindung für {projectName} ist abgelaufen oder wurde widerrufen. Rankheld kann keine neuen GSC-Daten synchronisieren, bis du die Verbindung erneuerst.",
      project: "Projekt: {projectName}",
      property: "Property: {propertyUrl}",
      googleAccount: "Google-Konto: {googleAccountEmail}",
      cta: "Google Search Console neu verbinden",
      note: "Nach dem erneuten Verbinden laufen die geplanten Synchronisierungen wieder an.",
    },
  },
  en: {
    common: {
      hi: "Hi {name}",
      ignoreIfNotYou: "If this wasn't you, you can safely ignore this email.",
      regards: "Cheers",
      teamSignoff: "The team",
    },
    verifyEmail: {
      subject: "Please verify your email address",
      heading: "Verify your email",
      intro: "Click the button below to verify your email address.",
      cta: "Verify email",
      expires: "This link expires in {hours} hours.",
    },
    passwordReset: {
      subject: "Reset your password",
      heading: "Reset your password",
      intro: "Click the button below to choose a new password.",
      cta: "Reset password",
      expires: "This link expires in {hours} hours.",
    },
    welcome: {
      subject: "Welcome!",
      heading: "Welcome aboard, {name}!",
      intro: "Your email has been verified. You can sign in any time.",
      cta: "Go to sign in",
    },
    emailChange: {
      subject: "Confirm your new email address",
      heading: "Confirm new email address",
      intro:
        "You asked to change your email from {oldEmail} to {newEmail}. Confirm the new address by clicking the button.",
      cta: "Confirm new email",
      expires: "This link expires in {hours} hours.",
    },
    gscAuthExpired: {
      subject: "Reconnect Google Search Console",
      heading: "Reconnect Google Search Console",
      intro:
        "The Google Search Console connection for {projectName} has expired or was revoked. Rankheld cannot sync new GSC data until you reconnect it.",
      project: "Project: {projectName}",
      property: "Property: {propertyUrl}",
      googleAccount: "Google account: {googleAccountEmail}",
      cta: "Reconnect Google Search Console",
      note: "Scheduled syncs will continue after the connection is refreshed.",
    },
  },
} satisfies Record<EmailLocale, Record<string, Record<string, string>>>;

export function fmt(template: string, vars: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}
