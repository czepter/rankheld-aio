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
      linkFallback:
        "Falls der Button nicht funktioniert, kopiere diesen Link in deinen Browser:",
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
      heading: "Willkommen, {name}!",
      intro:
        "Deine E-Mail-Adresse wurde bestätigt. Du kannst dich jetzt anmelden.",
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
      project: "Projekt",
      property: "Property",
      googleAccount: "Google-Konto",
      cta: "Google Search Console neu verbinden",
      note: "Nach dem erneuten Verbinden laufen die geplanten Synchronisierungen wieder an.",
    },
    rankingSummary: {
      subject: "Wochenbericht {projectName}: {headline}",
      eyebrow: "Wochenbericht · KW {week}",
      heading: "Rankings {range}",
      contextBoth: "{projectName} · SERP-Tracking und Search Console",
      contextSerpOnly: "{projectName} · SERP-Tracking",
      serpBand: "SERP-Tracking",
      serpBandMeta: "{trackedCount} Keywords",
      gscBand: "Search Console",
      gscBandMeta: "{range} · vs. Vorwoche",
      statVisibility: "Sichtbarkeit",
      statAvgPosition: "Ø Position",
      statTop10: "Keywords in Top 10",
      statClicks: "Klicks",
      statImpressions: "Impressionen",
      statCtr: "CTR",
      better: "{value} besser",
      worse: "{value} schlechter",
      unchanged: "unverändert",
      topRankings: "Top-Rankings",
      bestPositions: "beste Positionen",
      winners: "Größte Gewinner",
      losers: "Größte Verluste",
      vsLastWeek: "vs. Vorwoche",
      thresholds: "Wechsel in Top 10 und Top 3",
      newTop10: "neu in Top 10",
      newTop3: "neu in Top 3",
      leftTop10: "Top 10 verlassen",
      topQueries: "Top-Suchanfragen",
      byClicks: "nach Klicks",
      colKeyword: "Keyword",
      colChange: "Änderung",
      colPosition: "Position",
      colVolume: "Volumen",
      colQuery: "Suchanfrage",
      colClicks: "Klicks",
      colCtr: "CTR",
      colAvgPosition: "Ø Pos.",
      quietHeading: "Ruhige Woche",
      quietBody:
        "Kein Keyword hat sich um mehr als {threshold} Positionen bewegt und keines hat die Top 10 gewechselt.",
      cta: "Alle Rankings ansehen",
      footer:
        "Du bekommst diese E-Mail, weil der Wochenbericht für {projectName} aktiv ist. Versand montags, 07:00 Uhr.",
      headlineVisibility: "Sichtbarkeit {delta}",
      headlineQuiet: "keine nennenswerten Veränderungen",
    },
    rankingAlert: {
      subject: "{projectName}: {headline}",
      eyebrow: "Ranking-Alarm · {timestamp}",
      headingOne: "1 Veränderung bei {projectName}",
      headingMany: "{count} Veränderungen bei {projectName}",
      context: "Messungen, die seit dem letzten Alarm-Lauf neu sind",
      typeDrop: "Starker Abfall",
      typeGain: "Starker Anstieg",
      typeEnteredTop3: "Neu in Top 3",
      typeLeftTop3: "Top 3 verlassen",
      typeEnteredTop10: "Neu in Top 10",
      typeLeftTop10: "Top 10 verlassen",
      typeOvertaken: "Wettbewerber überholt",
      typeLost: "Aus dem Ranking gefallen",
      detailVolume: "{volume} Suchanfragen/Monat",
      detailNoVolume: "kein Suchvolumen hinterlegt",
      detailOvertake:
        "{competitor} steht jetzt auf {competitorPosition}, du auf {position}",
      detailMeasured: "{detail} · Messung vom {date}",
      cta: "Keywords im Detail ansehen",
      footer:
        "Alarme lösen aus bei Sprüngen ab ±{threshold} Positionen, beim Ein- und Austritt aus Top 10 oder Top 3, wenn ein Keyword ganz aus den Ergebnissen fällt und wenn ein verfolgter Wettbewerber dich überholt.",
      headlineDrop: "{keyword} {move}",
      headlineMore: "{headline} · {count} weitere Veränderungen",
      headlineMoreOne: "{headline} · 1 weitere Veränderung",
    },
  },
  en: {
    common: {
      hi: "Hi {name}",
      ignoreIfNotYou: "If this wasn't you, you can safely ignore this email.",
      regards: "Cheers",
      teamSignoff: "The team",
      linkFallback:
        "If the button does not work, paste this link into your browser:",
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
      heading: "Welcome, {name}!",
      intro: "Your email has been verified. You can sign in now.",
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
      project: "Project",
      property: "Property",
      googleAccount: "Google account",
      cta: "Reconnect Google Search Console",
      note: "Scheduled syncs will continue after the connection is refreshed.",
    },
    rankingSummary: {
      subject: "Weekly report {projectName}: {headline}",
      eyebrow: "Weekly report · week {week}",
      heading: "Rankings {range}",
      contextBoth: "{projectName} · SERP tracking and Search Console",
      contextSerpOnly: "{projectName} · SERP tracking",
      serpBand: "SERP tracking",
      serpBandMeta: "{trackedCount} keywords",
      gscBand: "Search Console",
      gscBandMeta: "{range} · vs. previous week",
      statVisibility: "Visibility",
      statAvgPosition: "Avg. position",
      statTop10: "Keywords in top 10",
      statClicks: "Clicks",
      statImpressions: "Impressions",
      statCtr: "CTR",
      better: "{value} better",
      worse: "{value} worse",
      unchanged: "unchanged",
      topRankings: "Top rankings",
      bestPositions: "best positions",
      winners: "Biggest gains",
      losers: "Biggest losses",
      vsLastWeek: "vs. previous week",
      thresholds: "Top 10 and top 3 changes",
      newTop10: "new in top 10",
      newTop3: "new in top 3",
      leftTop10: "left top 10",
      topQueries: "Top queries",
      byClicks: "by clicks",
      colKeyword: "Keyword",
      colChange: "Change",
      colPosition: "Position",
      colVolume: "Volume",
      colQuery: "Query",
      colClicks: "Clicks",
      colCtr: "CTR",
      colAvgPosition: "Avg. pos.",
      quietHeading: "A quiet week",
      quietBody:
        "No keyword moved more than {threshold} positions and none crossed the top 10.",
      cta: "View all rankings",
      footer:
        "You are receiving this because the weekly report is enabled for {projectName}. Sent Mondays, 07:00.",
      headlineVisibility: "visibility {delta}",
      headlineQuiet: "no notable changes",
    },
    rankingAlert: {
      subject: "{projectName}: {headline}",
      eyebrow: "Ranking alert · {timestamp}",
      headingOne: "1 change for {projectName}",
      headingMany: "{count} changes for {projectName}",
      context: "Measurements that are new since the last alert run",
      typeDrop: "Sharp drop",
      typeGain: "Sharp gain",
      typeEnteredTop3: "New in top 3",
      typeLeftTop3: "Left top 3",
      typeEnteredTop10: "New in top 10",
      typeLeftTop10: "Left top 10",
      typeOvertaken: "Overtaken by competitor",
      typeLost: "Dropped out of the rankings",
      detailVolume: "{volume} searches/month",
      detailNoVolume: "no search volume on file",
      detailOvertake:
        "{competitor} now ranks {competitorPosition}, you rank {position}",
      detailMeasured: "{detail} · measured on {date}",
      cta: "View keyword details",
      footer:
        "Alerts fire on jumps of ±{threshold} positions, on entering or leaving the top 10 or top 3, when a keyword drops out of the results entirely, and when a tracked competitor overtakes you.",
      headlineDrop: "{keyword} {move}",
      headlineMore: "{headline} · {count} more changes",
      headlineMoreOne: "{headline} · 1 more change",
    },
  },
} satisfies Record<EmailLocale, Record<string, Record<string, string>>>;

export function fmt(template: string, vars: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}

/** HTML-escape untrusted text for MJML bodies and attribute values. Not for subjects or text/plain. */
export function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
