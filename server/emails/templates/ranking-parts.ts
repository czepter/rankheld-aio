// Shared MJML fragments for the two ranking emails.
//
// The design canvas (design/emails/) draws these blocks with flexbox because
// an artboard is a browser. An email is not: everything here is table markup
// inside <mj-text>, or <mj-table>, which is what actually survives Outlook.
// Colours are the envelope's slate scale from ./layout.ts plus --success and
// --destructive out of app/assets/css/tailwind.css — no new palette.

export const COLORS = {
  page: "#f6f7fb",
  ink: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  hair: "#e2e8f0",
  up: "#15803d",
  upBg: "#f0fdf4",
  down: "#dc2626",
  downBg: "#fef2f2",
  warn: "#b45309",
  warnBg: "#fffbeb",
  serp: "#34a853",
  gsc: "#4285f4",
} as const;

const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/**
 * Keywords, query strings, project names and competitor domains are user
 * input on their way into an HTML document. The five transactional templates
 * that predate this file interpolate their props raw; these two carry far
 * more user-controlled text, so they escape.
 */
export function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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
        <mj-text font-size="11px" font-weight="600" letter-spacing="0.08em" text-transform="uppercase" color="${COLORS.muted}" padding-bottom="8px">
          ${esc(eyebrow)}
        </mj-text>
        <mj-text font-size="22px" font-weight="600" line-height="1.25" padding-bottom="6px">
          ${esc(title)}
        </mj-text>
        <mj-text font-size="13px" color="${COLORS.muted}" padding-bottom="24px">
          ${esc(context)}
        </mj-text>`;
}

/** Marks where the numbers stop coming from one source and start coming from another. */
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
        <mj-text padding-bottom="14px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.page};border-radius:0 8px 8px 0">
            <tr>
              <td width="3" style="background:${color};font-size:0;line-height:0">&nbsp;</td>
              <td style="padding:10px 12px">
                <div style="font-size:13px;font-weight:600;color:${COLORS.ink}">${esc(name)}</div>
                <div style="margin-top:2px;font-size:11px;color:${COLORS.muted}">${esc(meta)}</div>
              </td>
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

/**
 * Metric cells, `perRow` to a row. The SERP block uses three across; the
 * Search Console block uses two, because "118.940" does not fit a quarter of
 * 456px without breaking the type scale.
 */
export function statCells(cells: readonly StatCell[], perRow: number): string {
  const rows: StatCell[][] = [];
  for (let i = 0; i < cells.length; i += perRow) {
    rows.push(cells.slice(i, i + perRow));
  }
  const width = `${Math.floor(100 / perRow)}%`;

  const body = rows
    .map(
      (row) => `
            <tr>
${row
  .map(
    (
      cell,
    ) => `              <td width="${width}" style="padding:4px" valign="top">
                <div style="background:${COLORS.page};border-radius:8px;padding:12px 14px">
                  <div style="font-size:11px;color:${COLORS.muted}">${esc(cell.label)}</div>
                  <div style="margin-top:5px;font-family:${MONO};font-size:19px;font-weight:600;color:${COLORS.ink}">${esc(cell.value)}</div>
                  <div style="margin-top:3px;font-family:${MONO};font-size:12px;font-weight:600;color:${dirColor(cell.dir)}">${esc(cell.delta)}</div>
                </div>
              </td>`,
  )
  .join("\n")}
            </tr>`,
    )
    .join("\n");

  return `
        <mj-text padding-bottom="22px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 -4px">
${body}
          </table>
        </mj-text>`;
}

export function sectionHead(label: string, note?: string): string {
  return `
        <mj-text padding-bottom="0">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:1px solid ${COLORS.hair}">
            <tr>
              <td style="padding:0 0 8px;font-size:13px;font-weight:600;color:${COLORS.ink}">${esc(label)}</td>
              ${note ? `<td align="right" style="padding:0 0 8px;font-size:11px;color:${COLORS.muted}">${esc(note)}</td>` : ""}
            </tr>
          </table>
        </mj-text>`;
}

export type TableColumn = { label: string; width?: number };

/**
 * Four-column table: the first column flexes, the rest are fixed-width and
 * right-aligned. Cells after the first are raw HTML — build them with
 * `figure`, `dim` and `change`.
 */
export function dataTable({
  cols,
  rows,
}: {
  cols: readonly TableColumn[];
  rows: readonly (readonly string[])[];
}): string {
  const header = cols
    .map(
      (col, i) =>
        // `white-space:nowrap` on the fixed columns, not the first: the German
        // "ÄNDERUNG" wraps inside 62px at this letter-spacing and collides
        // with the next header. The keyword column absorbs the width instead.
        `              <th ${i === 0 ? 'align="left"' : `align="right" width="${col.width}"`} style="padding:9px 0 7px${i === 0 ? "" : ";padding-left:12px"};border-bottom:1px solid ${COLORS.hair};font-size:10px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:${COLORS.muted}${i === 0 ? "" : ";white-space:nowrap"}">${esc(col.label)}</th>`,
    )
    .join("\n");

  const body = rows
    .map(
      (row) => `            <tr>
${row
  .map(
    (cell, i) =>
      `              <td ${i === 0 ? 'align="left"' : 'align="right"'} style="padding:10px 0;border-bottom:1px solid ${COLORS.hair};${i === 0 ? `font-size:13px;font-weight:500;color:${COLORS.ink}` : "padding-left:12px"}">${cell}</td>`,
  )
  .join("\n")}
            </tr>`,
    )
    .join("\n");

  return `
        <mj-text padding-top="0" padding-bottom="0">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
${header}
            </tr>
${body}
          </table>
        </mj-text>`;
}

export const figure = (value: string) =>
  `<span style="font-family:${MONO};font-size:14px;font-weight:600;color:${COLORS.ink}">${esc(value)}</span>`;

export const dim = (value: string) =>
  `<span style="font-family:${MONO};font-size:12px;color:${COLORS.muted}">${esc(value)}</span>`;

export const change = (value: string, dir: Direction) =>
  `<span style="font-family:${MONO};font-size:12px;font-weight:600;color:${dirColor(dir)}">${esc(value)}</span>`;

export type AlertTone = "up" | "down" | "warn";

export function alertRow({
  type,
  tone,
  keyword,
  detail,
  right,
}: {
  type: string;
  tone: AlertTone;
  keyword: string;
  detail: string;
  right: string;
}): string {
  const fg =
    tone === "up" ? COLORS.up : tone === "warn" ? COLORS.warn : COLORS.down;
  const bg =
    tone === "up"
      ? COLORS.upBg
      : tone === "warn"
        ? COLORS.warnBg
        : COLORS.downBg;

  return `
        <mj-text padding-bottom="8px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${bg};border-radius:0 8px 8px 0">
            <tr>
              <td width="3" style="background:${fg};font-size:0;line-height:0">&nbsp;</td>
              <td style="padding:13px 14px">
                <div style="font-size:10px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${fg}">${esc(type)}</div>
                <div style="margin-top:4px;font-size:14px;font-weight:600;color:${COLORS.ink}">${esc(keyword)}</div>
                <div style="margin-top:3px;font-size:11px;color:${COLORS.muted}">${esc(detail)}</div>
              </td>
              <td align="right" valign="middle" style="padding:13px 14px 13px 0;white-space:nowrap;font-family:${MONO};font-size:14px;font-weight:600;color:${fg}">${esc(right)}</td>
            </tr>
          </table>
        </mj-text>`;
}

export function spacer(height = 26): string {
  return `
        <mj-spacer height="${height}px" />`;
}

export function button(label: string, href: string): string {
  return `
        <mj-button href="${esc(href)}" background-color="${COLORS.ink}" color="#ffffff" border-radius="8px" font-weight="500" font-size="14px" inner-padding="12px 24px" align="left" padding-top="26px">
          ${esc(label)}
        </mj-button>`;
}

export function footNote(text: string): string {
  return `
        <mj-divider border-width="1px" border-color="${COLORS.hair}" padding-top="22px" padding-bottom="16px" />
        <mj-text font-size="12px" color="${COLORS.muted}">
          ${esc(text)}
        </mj-text>`;
}
