/**
 * Google's words from Search Console, set in German. Google sends English
 * strings; a state that is not known here is shown as sent.
 */

/** Quotes in Google's strings come as ' or ’; matched as one. */
const normalizeQuotes = (value: string) =>
  value.replace(/[‘’‚′`´]/g, "'").trim();

const COVERAGE_LABELS: Record<string, string> = {
  "submitted and indexed": "Gesendet und indexiert",
  "indexed, not submitted in sitemap": "Indexiert, nicht in Sitemap gesendet",
  "indexed, though blocked by robots.txt":
    "Indexiert, obwohl durch robots.txt blockiert",
  "page with redirect": "Seite mit Weiterleitung",
  "excluded by 'noindex' tag": "Durch ‚noindex'-Tag ausgeschlossen",
  "blocked by robots.txt": "Durch robots.txt blockiert",
  "not found (404)": "Nicht gefunden (404)",
  "soft 404": "Soft 404",
  "server error (5xx)": "Serverfehler (5xx)",
  "redirect error": "Weiterleitungsfehler",
  "crawled - currently not indexed": "Gecrawlt – zurzeit nicht indexiert",
  "discovered - currently not indexed": "Gefunden – zurzeit nicht indexiert",
  "duplicate without user-selected canonical":
    "Duplikat – vom Nutzer nicht als kanonisch festgelegt",
  "duplicate, google chose different canonical than user":
    "Duplikat – Google hat eine andere Seite als der Nutzer als kanonisch bestimmt",
  "alternate page with proper canonical tag":
    "Alternative Seite mit richtigem kanonischen Tag",
  "blocked due to unauthorized request (401)":
    "Aufgrund einer nicht autorisierten Anfrage blockiert (401)",
  "blocked due to access forbidden (403)":
    "Aufgrund von verbotenem Zugriff blockiert (403)",
  "blocked due to other 4xx issue":
    "Aufgrund eines anderen 4xx-Problems blockiert",
  "url is unknown to google": "URL ist Google nicht bekannt",
};

/** The German name of a coverage state; the raw string when it is not known. */
export function coverageLabel(state: string | null | undefined): string {
  if (!state) return "unbekannt";
  const key = normalizeQuotes(state).toLowerCase();
  return COVERAGE_LABELS[key] ?? state;
}

const RICH_RESULT_LABELS: Record<string, string> = {
  breadcrumbs: "Navigationspfade",
  "product snippets": "Produkt-Snippets",
  "merchant listings": "Händlereinträge",
  faq: "FAQ",
  "review snippets": "Rezensions-Snippets",
};

/** The German name of a rich result type; the raw string when not known. */
export function richResultLabel(type: string): string {
  return RICH_RESULT_LABELS[type.trim().toLowerCase()] ?? type;
}
