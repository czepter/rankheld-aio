import { esc } from "../i18n";

// The app's light theme, as literal values. Email clients do not resolve CSS
// custom properties, so the tokens from app/assets/css/tailwind.css (`:root`)
// are copied here by name. When a token changes there, change it here.
//
// Emails stay light: inline styles cannot follow a dark-mode switch in most
// clients, and a half-inverted card reads worse than a light one.

export const COLORS = {
  /** --shell: the page behind the card */
  page: "#ededea",
  /** --card */
  card: "#ffffff",
  /** the 1px ring of --card-shadow */
  cardLine: "#e6e6e1",
  /** --card-2: stat tiles, fact boxes, quiet-week panel */
  inset: "#f7f7f4",
  /** --fg */
  ink: "#1c1c1a",
  /** --fg-2: secondary text, table headers */
  body: "#5b5b56",
  /** --rh-muted: tertiary figures only, never running text */
  muted: "#8a8a84",
  /** --line */
  hair: "#e3e3de",
  /** --line-soft: rules between table rows */
  hairSoft: "#ecece8",
  /** --blue-ink: links */
  link: "#2563c9",
  /** --on-fg: text on the primary button */
  onInk: "#ffffff",
  up: "#266b2a",
  upBg: "#e3f1e0",
  down: "#ad3626",
  downBg: "#fbe5e1",
  warn: "#8f6408",
  warnBg: "#f7eed6",
  /** --src-serp (--orange) */
  serp: "#c95f2a",
  /** --src-gsc (--blue) */
  gsc: "#2f6fd6",
} as const;

// The app self-hosts these three; an email cannot, so each stack falls back to
// the closest system face instead of fetching from a font host.
export const SANS =
  "'Hanken Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
export const SERIF =
  "'Source Serif 4', 'Iowan Old Style', Georgia, 'Times New Roman', serif";
export const MONO =
  "'DM Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

/**
 * The top-bar mark: three rising orange bars, drawn as table cells because
 * SVG does not survive Gmail or Outlook. The two shorter bars carry the
 * logo's 55 % and 80 % opacity pre-blended onto the page colour, since
 * Outlook ignores `opacity`.
 */
export function brand(): string {
  const bar = (height: number, color: string) =>
    `<td valign="bottom" style="padding:0 1px"><div style="width:4px;height:${height}px;line-height:${height}px;font-size:0;background:${color};border-radius:1px">&nbsp;</div></td>`;
  return `
        <mj-text padding="0">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td valign="bottom" style="padding:0 8px 2px 0">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    ${bar(6, "#d99f80")}
                    ${bar(10, "#d07b50")}
                    ${bar(14, COLORS.serp)}
                  </tr>
                </table>
              </td>
              <td valign="bottom" style="font-family:${SANS};font-size:15px;font-weight:600;line-height:18px;color:${COLORS.ink}">Rankheld</td>
            </tr>
          </table>
        </mj-text>`;
}

/** Page title: the serif the app uses for every page heading. */
export function heading(text: string): string {
  return `
        <mj-text font-family="${SERIF}" font-size="28px" line-height="1.2" letter-spacing="-0.01em" padding-bottom="18px">
          ${text}
        </mj-text>`;
}

export function paragraph(text: string, paddingBottom = 12): string {
  return `
        <mj-text font-size="15px" line-height="1.6" padding-bottom="${paddingBottom}px">
          ${text}
        </mj-text>`;
}

/** The primary button: dark fill, light text, the app's 8px radius. */
export function button(label: string, href: string, paddingTop = 12): string {
  return `
        <mj-button href="${esc(href)}" background-color="${COLORS.ink}" color="${COLORS.onInk}" border-radius="8px" font-size="14px" font-weight="500" inner-padding="12px 22px" align="left" padding-top="${paddingTop}px">
          ${label}
        </mj-button>`;
}

/** A hairline, then small secondary text: expiry, "ignore if not you". */
export function notes(lines: readonly string[]): string {
  return `
        <mj-divider border-width="1px" border-color="${COLORS.hair}" padding-top="28px" padding-bottom="18px" />
${lines
  .map(
    (line) => `
        <mj-text font-size="13px" line-height="1.55" color="${COLORS.body}" padding-bottom="6px">
          ${line}
        </mj-text>`,
  )
  .join("")}`;
}

/** The raw URL under a button, for clients that strip or break the button. */
export function linkFallback(label: string, href: string): string {
  return `
        <mj-text font-size="13px" line-height="1.55" color="${COLORS.body}" padding-top="10px" padding-bottom="6px">
          ${label}<br />
          <a href="${esc(href)}" style="color:${COLORS.link};word-break:break-all">${esc(href)}</a>
        </mj-text>`;
}

/** Label/value pairs in an inset box. Values are escaped here, labels are trusted. */
export function facts(
  rows: readonly { label: string; value: string }[],
): string {
  const body = rows
    .map(
      (row, i) => `
              <tr>
                <td valign="top" style="padding:${i === 0 ? 0 : 8}px 16px 0 0;font-size:13px;color:${COLORS.body};white-space:nowrap">${row.label}</td>
                <td valign="top" style="padding:${i === 0 ? 0 : 8}px 0 0;font-size:13px;font-weight:500;color:${COLORS.ink};word-break:break-all">${esc(row.value)}</td>
              </tr>`,
    )
    .join("");
  return `
        <mj-text padding-top="8px" padding-bottom="20px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.inset};border-radius:8px">
            <tr>
              <td style="padding:14px 16px">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0">${body}
                </table>
              </td>
            </tr>
          </table>
        </mj-text>`;
}
