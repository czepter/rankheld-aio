// Shared MJML fragments for the two ranking emails.
//
// Everything here is table markup inside <mj-text>, which is what survives
// Outlook. Colours and type come from ./theme.ts, which mirrors the app's
// light tokens; no colour is defined in this file.

import { esc, type EmailLocale } from "../i18n";
import { COLORS, MONO, SERIF, button as primaryButton } from "./theme";

export { COLORS, esc };

/** `2026-09-06` as "06.09.2026" (de) or "06/09/2026" (en). */
export function isoDay(locale: EmailLocale, iso: string): string {
  const [year, month, day] = iso.split("-");
  return locale === "de"
    ? `${day}.${month}.${year}`
    : `${day}/${month}/${year}`;
}

export type Direction = "up" | "down" | null;

export const dirColor = (dir: Direction) =>
  dir === "up" ? COLORS.up : dir === "down" ? COLORS.down : COLORS.muted;

export function head({
  eyebrow,
  title,
  context,
}: {
  eyebrow: string;
  title: string;
  context: string;
}): string {
  return `
        <mj-text font-size="13px" color="${COLORS.body}" padding-bottom="8px">
          ${esc(eyebrow)}
        </mj-text>
        <mj-text font-family="${SERIF}" font-size="28px" line-height="1.2" letter-spacing="-0.01em" padding-bottom="8px">
          ${esc(title)}
        </mj-text>
        <mj-text font-size="13px" color="${COLORS.body}" padding-bottom="28px">
          ${esc(context)}
        </mj-text>`;
}

/**
 * Marks where the numbers stop coming from one source and start coming from
 * another. The swatch is the source's series colour in the app's charts, so
 * the mail and the dashboard name a source the same way.
 */
export function sourceBand({
  name,
  color,
  meta,
}: {
  name: string;
  color: string;
  meta: string;
}): string {
  return `
        <mj-text padding-bottom="10px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td width="16" valign="middle" style="padding:0"><div style="width:10px;height:10px;line-height:10px;font-size:0;border-radius:3px;background:${color}">&nbsp;</div></td>
              <td valign="middle" style="font-size:14px;font-weight:600;color:${COLORS.ink}">${esc(name)}</td>
              <td align="right" valign="middle" style="font-size:12px;color:${COLORS.body}">${esc(meta)}</td>
            </tr>
          </table>
        </mj-text>`;
}

export type StatCell = {
  label: string;
  value: string;
  delta: string;
  dir: Direction;
};

/** Tiles with this class stand one under the other below 480px (see ./layout.ts). */
export const STACKED_ON_MOBILE = "rh-stack";

/**
 * Metric cells, `perRow` to a row. The SERP block uses three across; the
 * Search Console block uses two, because "118.940" does not fit a quarter of
 * the 478px card body without breaking the type scale.
 */
export function statCells(cells: readonly StatCell[], perRow: number): string {
  const rows: StatCell[][] = [];
  for (let i = 0; i < cells.length; i += perRow) {
    rows.push(cells.slice(i, i + perRow));
  }
  const width = `${Math.floor(100 / perRow)}%`;
  /* A third of a phone is too narrow for "10,5 %" over "−3 Punkte"; tiles
     without a change ("neu in Top 10: 2") fit. */
  const stacked =
    perRow >= 3 && cells.some((cell) => cell.delta)
      ? ` class="${STACKED_ON_MOBILE}"`
      : "";

  const body = rows
    .map(
      (row) => `
            <tr>
${row
  .map(
    // Gutters only between tiles, so the outer tiles sit flush with the
    // card's content edge like every other block.
    (
      cell,
      i,
    ) => `              <td${stacked} width="${width}" style="padding:0 ${i === row.length - 1 ? 0 : 4}px 8px ${i === 0 ? 0 : 4}px" valign="top">
                <div style="background:${COLORS.inset};border:1px solid ${COLORS.hairSoft};border-radius:8px;padding:12px 14px">
                  <div style="font-size:12px;color:${COLORS.body}">${esc(cell.label)}</div>
                  <div style="margin-top:6px;font-family:${MONO};font-size:20px;font-weight:500;letter-spacing:-0.01em;color:${COLORS.ink}">${esc(cell.value)}</div>
                  <div style="margin-top:3px;font-family:${MONO};font-size:12px;font-weight:500;color:${dirColor(cell.dir)}">${esc(cell.delta) || "&nbsp;"}</div>
                </div>
              </td>`,
  )
  .join("\n")}
            </tr>`,
    )
    .join("\n");

  return `
        <mj-text padding-bottom="20px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${body}
          </table>
        </mj-text>`;
}

export function sectionHead(label: string, note?: string): string {
  return `
        <mj-text padding-bottom="0">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:1px solid ${COLORS.hair}">
            <tr>
              <td style="padding:0 0 8px;font-size:14px;font-weight:600;color:${COLORS.ink}">${esc(label)}</td>
              ${note ? `<td align="right" style="padding:0 0 8px;font-size:12px;color:${COLORS.body}">${esc(note)}</td>` : ""}
            </tr>
          </table>
        </mj-text>`;
}

export type TableColumn = {
  label: string;
  width?: number;
  /**
   * False: only drawn on a screen wider than 480px (`DESKTOP_ONLY`). A client
   * that ignores media queries leaves it out too, so a phone never gets a
   * keyword column a few letters wide.
   */
  mobile?: false;
};

/**
 * Hidden by an inline style, shown above 480px by ./layout.ts. Outlook on
 * Windows ignores both and shows it, which suits a desktop client.
 */
export const DESKTOP_ONLY = "rh-desk";

/**
 * A table whose first column flexes and whose other columns are fixed-width
 * and right-aligned. Cells after the first are raw HTML — build them with
 * `figure`, `dim` and `change`.
 *
 * The layout is fixed, so the first column gets every pixel the others leave
 * rather than shrinking to its narrowest word piece; and the first column
 * breaks between words, inside a word only when the word alone is wider than
 * the column. MJML's text block sets `word-break:break-word`, which let a
 * narrow screen split "hochzeitsfoto|graf" (RANKH-148).
 */
export function dataTable({
  cols,
  rows,
}: {
  cols: readonly TableColumn[];
  rows: readonly (readonly string[])[];
}): string {
  const desktopOnly = (i: number) => cols[i]?.mobile === false;
  const desk = (i: number) =>
    desktopOnly(i) ? ` class="${DESKTOP_ONLY}"` : "";
  const hidden = (i: number) => (desktopOnly(i) ? ";display:none" : "");
  const header = cols
    .map(
      (col, i) =>
        // `white-space:nowrap` on the fixed columns, not the first: a German
        // header like "Änderung" would otherwise wrap inside its fixed width
        // and collide with the next one. The keyword column absorbs the width.
        `              <th${desk(i)} ${i === 0 ? 'align="left"' : `align="right" width="${col.width}"`} style="padding:10px 0 8px${i === 0 ? "" : `;padding-left:12px;width:${col.width}px`};border-bottom:1px solid ${COLORS.hair};font-size:12px;font-weight:500;color:${COLORS.body}${i === 0 ? "" : ";white-space:nowrap"}${hidden(i)}">${esc(col.label)}</th>`,
    )
    .join("\n");

  const body = rows
    .map(
      (row) => `            <tr>
${row
  .map(
    (cell, i) =>
      `              <td${desk(i)} ${i === 0 ? 'align="left"' : 'align="right"'} style="padding:10px 0;border-bottom:1px solid ${COLORS.hairSoft};${i === 0 ? `font-size:14px;color:${COLORS.ink};word-break:normal;overflow-wrap:break-word;word-wrap:break-word;hyphens:manual` : "padding-left:12px"}${hidden(i)}">${cell}</td>`,
  )
  .join("\n")}
            </tr>`,
    )
    .join("\n");

  return `
        <mj-text padding-top="0" padding-bottom="0">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed;width:100%">
            <tr>
${header}
            </tr>
${body}
          </table>
        </mj-text>`;
}

export const figure = (value: string) =>
  `<span style="font-family:${MONO};font-size:14px;font-weight:500;color:${COLORS.ink}">${esc(value)}</span>`;

export const dim = (value: string) =>
  `<span style="font-family:${MONO};font-size:13px;color:${COLORS.muted}">${esc(value)}</span>`;

export const change = (value: string, dir: Direction) =>
  `<span style="font-family:${MONO};font-size:13px;font-weight:500;white-space:nowrap;color:${dirColor(dir)}">${esc(value)}</span>`;

export type AlertTone = "up" | "down" | "warn";

const TONE_COLORS: Record<AlertTone, { fg: string; bg: string }> = {
  up: { fg: COLORS.up, bg: COLORS.upBg },
  down: { fg: COLORS.down, bg: COLORS.downBg },
  warn: { fg: COLORS.warn, bg: COLORS.warnBg },
};

/**
 * One keyword per row. `types` holds one label, or two when the keyword moved
 * and was overtaken on the same night; the first label's tone colours the
 * move on the right.
 */
export function alertRow({
  types,
  keyword,
  detail,
  note,
  right,
}: {
  types: readonly { label: string; tone: AlertTone }[];
  keyword: string;
  detail: string;
  /** An extra line under the detail, same size; omitted rows carry no markup for it. */
  note?: string;
  right: string;
}): string {
  const primary = TONE_COLORS[types[0]?.tone ?? "down"];
  const chips = types
    .map(({ label, tone }) => {
      const { fg, bg } = TONE_COLORS[tone];
      return `<span style="display:inline-block;margin:0 4px 4px 0;padding:2px 8px;border-radius:999px;background:${bg};font-size:11px;font-weight:600;line-height:16px;color:${fg}">${esc(label)}</span>`;
    })
    .join("");

  return `
        <mj-text padding-bottom="8px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.inset};border:1px solid ${COLORS.hairSoft};border-radius:8px">
            <tr>
              <td style="padding:14px 16px 14px 16px">
                <div style="font-size:0;line-height:0">${chips}</div>
                <div style="margin-top:4px;font-size:15px;font-weight:600;color:${COLORS.ink}">${esc(keyword)}</div>
                <div style="margin-top:3px;font-size:12px;color:${COLORS.body}">${esc(detail)}</div>${
                  note
                    ? `
                <div style="margin-top:3px;font-size:12px;color:${COLORS.body}">${esc(note)}</div>`
                    : ""
                }
              </td>
              <td align="right" valign="middle" style="padding:14px 16px 14px 0;white-space:nowrap;font-family:${MONO};font-size:16px;font-weight:500;color:${primary.fg}">${esc(right)}</td>
            </tr>
          </table>
        </mj-text>`;
}

export function spacer(height = 26): string {
  return `
        <mj-spacer height="${height}px" />`;
}

export function button(label: string, href: string): string {
  return primaryButton(esc(label), href, 28);
}

export function footNote(
  text: string,
  link?: { label: string; href: string },
): string {
  const extra = link
    ? `<br /><a href="${esc(link.href)}" style="color:${COLORS.body};text-decoration:underline">${esc(link.label)}</a>`
    : "";
  return `
        <mj-divider border-width="1px" border-color="${COLORS.hair}" padding-top="28px" padding-bottom="16px" />
        <mj-text font-size="12px" line-height="1.55" color="${COLORS.body}">
          ${esc(text)}${extra}
        </mj-text>`;
}
