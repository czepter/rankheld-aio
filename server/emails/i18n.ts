// Email-specific string bundle. Kept separate from the user-facing
// @nuxtjs/i18n bundle because emails render server-side without the i18n
// composable. Add new templates here in lockstep with the Vue template files.

export type EmailLocale = "de" | "en";

/**
 * Restricts any stored or user-supplied locale to the supported email locales.
 * Falls back to `"en"` for unknown, empty, or malformed values.
 */
export function normalizeEmailLocale(value: unknown): EmailLocale {
  return value === "de" ? "de" : "en";
}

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
    projectInvitation: {
      subject: "Einladung zum Projekt {projectName}",
      heading: "Einladung zu {projectName}",
      intro:
        "{inviterName} lädt dich als {roleLabel} zum Projekt {projectName} ein.",
      roleEditor: "Bearbeiter",
      roleViewer: "Leser",
      cta: "Einladung ansehen",
      expires: "Der Link gilt {days} Tage und nur für diese E-Mail-Adresse.",
    },
    teamInvitation: {
      subject: "Einladung ins Team {teamName}",
      heading: "Einladung ins Team {teamName}",
      intro:
        "{inviterName} lädt dich als {roleLabel} ins Team {teamName} ein. Die Rolle gilt für alle Properties des Teams.",
      roleEditor: "Bearbeiter",
      roleViewer: "Leser",
      cta: "Einladung ansehen",
      expires: "Der Link gilt {days} Tage und nur für diese E-Mail-Adresse.",
    },
    serpCatchUp: {
      subject: "Rank-Tracking: {count} Messungen am {date} ausgeblieben",
      subjectOne: "Rank-Tracking: 1 Messung am {date} ausgeblieben",
      heading: "Messungen ausgeblieben",
      intro:
        "Für {count} fällige Keywords wurde am {date} kein Messauftrag erteilt, auch nicht bei den Nachholversuchen bis {lastAttempt} UTC. Für diesen Tag gibt es keinen Messwert.",
      introOne:
        "Für 1 fälliges Keyword wurde am {date} kein Messauftrag erteilt, auch nicht bei den Nachholversuchen bis {lastAttempt} UTC. Für diesen Tag gibt es keinen Messwert.",
      missing: "Fehlende Messungen",
      date: "Tag (UTC)",
      lastError: "Letzter Fehler",
      noError: "Kein Fehler gespeichert",
      cta: "DataForSEO-Status ansehen",
      note: "Keywords am Kostenlimit sind nicht mitgezählt. Der nächste Tageslauf beginnt um 04:00 UTC.",
    },
    spendLimit: {
      subject: "Kostenlimit {level}: {scopeLabel}",
      heading: "Kostenlimit zu {percent} % erreicht",
      intro:
        "Der Verbrauch hat {percent} % des Limits erreicht: {scopeLabel}, Zeitraum {period}.",
      levelWarning: "80 %",
      levelReached: "100 %",
      scopeProjectMonth: "Monatslimit des Projekts {projectName}",
      scopeInstanceDay: "Tageslimit der Instanz",
      scopeInstanceMonth: "Monatslimit der Instanz",
      limit: "Limit",
      used: "Verbraucht",
      period: "Zeitraum",
      cta: "Kostenlimits ansehen",
      noteReached:
        "Neue Prüfungen und Abfragen, die das Limit überschreiten würden, werden ausgesetzt, bis der Zeitraum endet oder das Limit angehoben wird.",
      noteWarning:
        "Ab 90 % des Limits werden nur noch bereits eingerichtete Prüfungen ausgeführt, manuelle Abfragen werden abgelehnt.",
    },
    gaAuthExpired: {
      subject: "{source} Verbindung erneuern",
      heading: "{source} neu verbinden",
      intro:
        "Die {source} Verbindung für {projectName} ist abgelaufen oder wurde widerrufen. Rankheld kann keine neuen Analytics-Daten synchronisieren, bis du die Verbindung erneuerst. Bereits gespeicherte Tage bleiben erhalten.",
      project: "Projekt",
      property: "Analytics-Property",
      site: "Website",
      googleAccount: "Google-Konto",
      connection: "Verbindung",
      cta: "{source} neu verbinden",
      note: "Nach dem erneuten Verbinden laufen die geplanten Synchronisierungen wieder an.",
    },
    bingAuthExpired: {
      subject: "Bing Verbindung erneuern",
      heading: "Bing neu verbinden",
      intro:
        "Die Bing Verbindung für {projectName} ist abgelaufen oder wurde widerrufen. Rankheld kann keine neuen Bing-Daten abgleichen, bis du die Verbindung erneuerst. Bereits gespeicherte Daten bleiben erhalten.",
      project: "Projekt",
      site: "Website",
      account: "Bing-Konto",
      cta: "Bing neu verbinden",
      note: "Nach dem erneuten Verbinden laufen die geplanten Abgleiche wieder an.",
    },
    auditCritical: {
      subject: "{projectName}: {headline}",
      headlineOne: "1 neues kritisches Problem",
      headlineMany: "{count} neue kritische Probleme",
      intro:
        "Der geplante Site-Audit für {projectName} vom {date} hat gefunden, was im Lauf davor nicht da war.",
      pagesOne: "1 Seite",
      pagesMany: "{count} Seiten",
      cta: "Probleme ansehen",
      note: "Abschalten lässt sich diese Mail im Zeitplan des Site-Audits.",
    },
    domainAlert: {
      subject: "{projectName}: Änderungen bei {domain}",
      intro: "Die Prüfung von {domain} am {date} zeigt:",
      traffic_drop: "Geschätzter Traffic gesunken: von {from} auf {to}",
      rank_drop: "Domain-Rank gesunken: von {from} auf {to}",
      links_lost: "Wertvolle Links verloren: {count}",
      spam_links: "Neue Spam-Links: {count}",
      cta: "Projekt ansehen",
      note: "Abschalten lässt sich diese Mail mit der Domain-Beobachtung.",
    },
    auditWorsened: {
      subject: "{projectName}: {headline}",
      headlineOne: "1 Prüfung hat sich verschlechtert",
      headlineMany: "{count} Prüfungen haben sich verschlechtert",
      intro:
        "Im geplanten Site-Audit für {projectName} vom {date} steht schlechter da als bei der letzten Prüfung:",
      critical: "Kritisch",
      warning: "Hinweis",
      pagesOne: "1 Seite",
      pagesMany: "{count} Seiten",
      cta: "Probleme ansehen",
      note: "Abschalten lässt sich diese Mail im Zeitplan des Site-Audits.",
    },
    rankingSummary: {
      subject: "Wochenbericht {projectName}: {headline}",
      eyebrow: "Wochenbericht · KW {week}",
      heading: "Rankings {range}",
      contextBoth: "{projectName} · SERP-Tracking und Search Console",
      contextSerpOnly: "{projectName} · SERP-Tracking",
      serpBand: "SERP-Tracking",
      serpBandMeta: "{trackedCount} Keywords",
      asOf: "Stand {date}",
      headlineUnknown: "kein Wochenvergleich möglich",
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
      points: "{value} Punkte",
      pointOne: "{value} Punkt",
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
      turnOff: "Wochenbericht abschalten",
      footer:
        "Du bekommst diese E-Mail, weil der Wochenbericht für {projectName} aktiv ist. Versand montags, 07:00 Uhr.",
      headlineVisibility: "Sichtbarkeit {delta}",
      headlineQuiet: "keine nennenswerten Veränderungen",
      firstHeading: "Diese Woche zuerst",
      firstNote: "aus Maßnahmen",
      firstFixTag: "Beheben",
      firstCardTag: "Chance",
      firstFixClicks: "{clicks} Klicks in 28 Tagen betroffen",
      firstFixNoClicks: "Betrifft Seiten ohne Klickdaten",
      firstPossible: "≈ +{clicks} Klicks",
      firstPossibleLow: "< 1 Klick",
      firstStep: "Erster Schritt: {step}",
      firstNoStep: "Noch kein Schritt offen",
      firstCta: "Alle Maßnahmen ansehen",
      ruleFixHttpErrors: "Seiten mit HTTP-Fehler: {count}",
      ruleFixNoindexWithTraffic: "Seiten mit noindex trotz Klicks: {count}",
      ruleFixCanonicalElsewhere:
        "Seiten mit Canonical auf eine andere URL: {count}",
      ruleFixLeftTop10: "Keywords aus den Top 10 gefallen: {count}",
      ruleFixAuditCritical: "Kritische Befunde im Site-Audit: {count}",
      stepTrackTopQuery: "Wichtigste Suchanfrage ins Tracking aufnehmen",
      stepQueryInTitle: "Suchanfrage in Title oder H1 aufnehmen",
      stepShortenTitle: "Title kürzen",
      stepWriteMetaDescription: "Meta-Description schreiben",
      stepMoreInternalLinks: "Mehr interne Links setzen",
      stepExpandContent: "Inhalt ausbauen",
      stepAddAltTexts: "Alt-Texte ergänzen",
      stepFixLcp: "Ladezeit des größten Elements (LCP) verbessern",
      stepFixCls: "Layout-Verschiebungen (CLS) beheben",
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
      typeReenteredTop3: "Wieder in Top 3",
      typeLeftTop3: "Top 3 verlassen",
      typeEnteredTop10: "Neu in Top 10",
      typeReenteredTop10: "Wieder in Top 10",
      typeLeftTop10: "Top 10 verlassen",
      typeOvertaken: "Wettbewerber überholt",
      typeLost: "Aus dem Ranking gefallen",
      detailVolume: "{volume} Suchanfragen/Monat",
      detailNoVolume: "kein Suchvolumen hinterlegt",
      detailOvertake:
        "{competitor} steht jetzt auf {competitorPosition}, du auf {position}",
      detailMeasured: "{detail} · Messung vom {date}",
      volatileRange:
        "Schwankt stark: Position {best} bis {worst} in den letzten {count} Messungen",
      volatileSingle:
        "Schwankt stark: Position {best} in den letzten {count} Messungen",
      volatileRangeUnranked:
        "Schwankt stark: Position {best} bis {worst} und zeitweise nicht gefunden in den letzten {count} Messungen",
      volatileSingleUnranked:
        "Schwankt stark: Position {best} und zeitweise nicht gefunden in den letzten {count} Messungen",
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
    projectInvitation: {
      subject: "Invitation to the project {projectName}",
      heading: "Invitation to {projectName}",
      intro:
        "{inviterName} invites you to the project {projectName} as {roleLabel}.",
      roleEditor: "editor",
      roleViewer: "viewer",
      cta: "View the invitation",
      expires:
        "The link is valid for {days} days and only for this email address.",
    },
    teamInvitation: {
      subject: "Invitation to the team {teamName}",
      heading: "Invitation to the team {teamName}",
      intro:
        "{inviterName} invites you to the team {teamName} as {roleLabel}. The role applies to every property of the team.",
      roleEditor: "editor",
      roleViewer: "viewer",
      cta: "View the invitation",
      expires:
        "The link is valid for {days} days and only for this email address.",
    },
    serpCatchUp: {
      subject: "Rank tracking: {count} measurements missing on {date}",
      subjectOne: "Rank tracking: 1 measurement missing on {date}",
      heading: "Measurements missing",
      intro:
        "{count} keywords that were due on {date} got no measurement task, not even in the catch-up attempts until {lastAttempt} UTC. There is no value for that day.",
      introOne:
        "1 keyword that was due on {date} got no measurement task, not even in the catch-up attempts until {lastAttempt} UTC. There is no value for that day.",
      missing: "Missing measurements",
      date: "Day (UTC)",
      lastError: "Last error",
      noError: "No error recorded",
      cta: "View DataForSEO status",
      note: "Keywords held at a spend limit are not counted. The next daily run starts at 04:00 UTC.",
    },
    spendLimit: {
      subject: "Spend limit {level}: {scopeLabel}",
      heading: "Spend limit {percent}% reached",
      intro:
        "Spending has reached {percent}% of the limit: {scopeLabel}, period {period}.",
      levelWarning: "80%",
      levelReached: "100%",
      scopeProjectMonth: "Monthly limit of project {projectName}",
      scopeInstanceDay: "Daily limit of the instance",
      scopeInstanceMonth: "Monthly limit of the instance",
      limit: "Limit",
      used: "Used",
      period: "Period",
      cta: "View spend limits",
      noteReached:
        "New checks and lookups that would pass the limit are held back until the period ends or the limit is raised.",
      noteWarning:
        "From 90% of the limit on, only checks that are already set up run; manual lookups are refused.",
    },
    gaAuthExpired: {
      subject: "Reconnect {source}",
      heading: "Reconnect {source}",
      intro:
        "The {source} connection for {projectName} has expired or was revoked. Rankheld cannot sync new analytics data until you reconnect it. Days that are already stored stay available.",
      project: "Project",
      property: "Analytics property",
      site: "Website",
      googleAccount: "Google account",
      connection: "Connection",
      cta: "Reconnect {source}",
      note: "Scheduled syncs will continue after the connection is refreshed.",
    },
    bingAuthExpired: {
      subject: "Reconnect Bing",
      heading: "Reconnect Bing",
      intro:
        "The Bing connection for {projectName} has expired or was revoked. Rankheld cannot sync new Bing data until you reconnect it. Data that is already stored stays available.",
      project: "Project",
      site: "Website",
      account: "Bing account",
      cta: "Reconnect Bing",
      note: "Scheduled syncs will continue after the connection is refreshed.",
    },
    auditCritical: {
      subject: "{projectName}: {headline}",
      headlineOne: "1 new critical issue",
      headlineMany: "{count} new critical issues",
      intro:
        "The scheduled site audit of {projectName} on {date} found what was not there in the run before.",
      pagesOne: "1 page",
      pagesMany: "{count} pages",
      cta: "View issues",
      note: "You can switch this email off in the site audit schedule.",
    },
    domainAlert: {
      subject: "{projectName}: changes for {domain}",
      intro: "The check of {domain} on {date} shows:",
      traffic_drop: "Estimated traffic fell from {from} to {to}",
      rank_drop: "Domain rank fell from {from} to {to}",
      links_lost: "Valuable links lost: {count}",
      spam_links: "New spam links: {count}",
      cta: "View project",
      note: "This email stops when you switch the domain watch off.",
    },
    auditWorsened: {
      subject: "{projectName}: {headline}",
      headlineOne: "1 check got worse",
      headlineMany: "{count} checks got worse",
      intro:
        "The scheduled site audit of {projectName} on {date} looks worse than the last time here:",
      critical: "Critical",
      warning: "Hint",
      pagesOne: "1 page",
      pagesMany: "{count} pages",
      cta: "View issues",
      note: "You can switch this email off in the site audit schedule.",
    },
    rankingSummary: {
      subject: "Weekly report {projectName}: {headline}",
      eyebrow: "Weekly report · week {week}",
      heading: "Rankings {range}",
      contextBoth: "{projectName} · SERP tracking and Search Console",
      contextSerpOnly: "{projectName} · SERP tracking",
      serpBand: "SERP tracking",
      serpBandMeta: "{trackedCount} keywords",
      asOf: "as of {date}",
      headlineUnknown: "no weekly comparison possible",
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
      points: "{value} points",
      pointOne: "{value} point",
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
      turnOff: "Turn off the weekly report",
      footer:
        "You are receiving this because the weekly report is enabled for {projectName}. Sent Mondays, 07:00.",
      headlineVisibility: "visibility {delta}",
      headlineQuiet: "no notable changes",
      firstHeading: "Do this first this week",
      firstNote: "from Actions",
      firstFixTag: "Fix",
      firstCardTag: "Opportunity",
      firstFixClicks: "{clicks} clicks in 28 days affected",
      firstFixNoClicks: "Affects pages without click data",
      firstPossible: "≈ +{clicks} clicks",
      firstPossibleLow: "< 1 click",
      firstStep: "First step: {step}",
      firstNoStep: "No open step yet",
      firstCta: "View all actions",
      ruleFixHttpErrors: "Pages with HTTP errors: {count}",
      ruleFixNoindexWithTraffic: "Pages set to noindex despite clicks: {count}",
      ruleFixCanonicalElsewhere:
        "Pages whose canonical points to another URL: {count}",
      ruleFixLeftTop10: "Keywords that left the top 10: {count}",
      ruleFixAuditCritical: "Critical site audit findings: {count}",
      stepTrackTopQuery: "Track the top search query",
      stepQueryInTitle: "Put the search query into the title or H1",
      stepShortenTitle: "Shorten the title",
      stepWriteMetaDescription: "Write a meta description",
      stepMoreInternalLinks: "Add more internal links",
      stepExpandContent: "Expand the content",
      stepAddAltTexts: "Add alt texts",
      stepFixLcp: "Improve the largest element's load time (LCP)",
      stepFixCls: "Fix layout shifts (CLS)",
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
      typeReenteredTop3: "Back in top 3",
      typeLeftTop3: "Left top 3",
      typeEnteredTop10: "New in top 10",
      typeReenteredTop10: "Back in top 10",
      typeLeftTop10: "Left top 10",
      typeOvertaken: "Overtaken by competitor",
      typeLost: "Dropped out of the rankings",
      detailVolume: "{volume} searches/month",
      detailNoVolume: "no search volume on file",
      detailOvertake:
        "{competitor} now ranks {competitorPosition}, you rank {position}",
      detailMeasured: "{detail} · measured on {date}",
      volatileRange:
        "Volatile: position {best} to {worst} over the last {count} measurements",
      volatileSingle:
        "Volatile: position {best} over the last {count} measurements",
      volatileRangeUnranked:
        "Volatile: position {best} to {worst} and at times not found over the last {count} measurements",
      volatileSingleUnranked:
        "Volatile: position {best} and at times not found over the last {count} measurements",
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
