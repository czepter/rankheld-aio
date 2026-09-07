// Shared markup for the ranking-email artboards.
//
// Every helper here maps 1:1 onto an MJML construct so the mockup can be
// translated without invention: a row is an <mj-table> row, a section head is
// an <mj-text>, the button is an <mj-button>. Colours come from the existing
// email envelope (server/emails/templates/layout.ts) plus --success and
// --destructive out of app/assets/css/tailwind.css.

export const c = {
  page: "#f6f7fb",
  card: "#ffffff",
  ink: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  hair: "#e2e8f0",
  brand: "#c6cc00",
  up: "#15803d",
  upBg: "#f0fdf4",
  down: "#dc2626",
  downBg: "#fef2f2",
  warn: "#b45309",
  warnBg: "#fffbeb",
};

export const sans = "Inter, Arial, sans-serif";
export const mono = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/** The white 12px-radius card with the brand rule — MJML's mj-section. */
export const card = (body) => `    <div style="background: ${c.card}; border-radius: 12px; overflow: hidden">
      <div style="height: 3px; background: ${c.brand}"></div>
      <div style="padding: 32px">
${body}
      </div>
    </div>`;

/** One 520px email on the client's page background. `inner` replaces the
 *  single-column body when an artboard shows several emails side by side. */
export const email = ({ preview, body, w = 680, inner }) => `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
  <style>
    body { margin: 0; font-family: ${sans}; color: ${c.ink}; -webkit-font-smoothing: antialiased; }
    a { color: ${c.ink}; }
    a:hover { color: #475569; }
    p { margin: 0; }
  </style>
</helmet>
<div style="width: ${w}px; background: ${c.page}; padding: 36px 0 44px; box-sizing: border-box">
${inner ?? `  <div style="width: 520px; margin: 0 auto">
    <p style="margin: 0 0 14px; padding: 0 4px; font-size: 11px; color: ${c.muted}; letter-spacing: 0.01em">${preview}</p>
${card(body)}
    <p style="margin: 18px 0 0; text-align: center; font-size: 11px; color: ${c.muted}">Rankheld · <a href="#" style="color: ${c.muted}">Benachrichtigungen verwalten</a></p>
  </div>`}
</div>
</x-dc>
</body>
</html>
`;

/** Eyebrow + headline + context line. */
export const head = ({ eyebrow, title, context }) => `        <p style="margin: 0 0 8px; font-size: 11px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${c.muted}">${eyebrow}</p>
        <h1 style="margin: 0 0 6px; font-size: 22px; line-height: 1.25; font-weight: 600; color: ${c.ink}">${title}</h1>
        <p style="margin: 0 0 24px; font-size: 13px; color: ${c.muted}">${context}</p>`;

/** Three metric cells in one row. `dir` is "up" | "down" | null (null = neutral). */
export const stats = (cells) => `        <div style="display: flex; gap: 8px; margin-bottom: 26px">
${cells
  .map(
    (s) => `          <div style="flex: 1; min-width: 0; padding: 12px 14px; background: ${c.page}; border-radius: 8px">
            <p style="margin: 0 0 5px; font-size: 11px; color: ${c.muted}">${s.label}</p>
            <p style="margin: 0 0 3px; font-family: ${mono}; font-size: 20px; font-weight: 600; color: ${c.ink}">${s.value}</p>
            <p style="margin: 0; font-family: ${mono}; font-size: 12px; font-weight: 600; color: ${s.dir === "up" ? c.up : s.dir === "down" ? c.down : c.muted}">${s.delta}</p>
          </div>`,
  )
  .join("\n")}
        </div>`;

export const sectionHead = (label, note) => `        <div style="display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding-bottom: 8px; border-bottom: 1px solid ${c.hair}">
          <p style="margin: 0; font-size: 13px; font-weight: 600; color: ${c.ink}">${label}</p>
          ${note ? `<p style="margin: 0; font-size: 11px; color: ${c.muted}">${note}</p>` : ""}
        </div>`;

/** Rank-delta pill. */
export const delta = (text, dir) => {
  const fg = dir === "up" ? c.up : dir === "down" ? c.down : c.muted;
  const bg = dir === "up" ? c.upBg : dir === "down" ? c.downBg : c.page;
  return `<span style="display: inline-block; padding: 2px 8px; border-radius: 999px; background: ${bg}; font-family: ${mono}; font-size: 12px; font-weight: 600; color: ${fg}">${text}</span>`;
};

/** Keyword row: name · from → to · delta pill. */
export const moverRow = ({ keyword, from, to, change, dir, meta }) => `        <div style="display: flex; align-items: center; gap: 12px; padding: 11px 0; border-bottom: 1px solid ${c.hair}">
          <div style="flex: 1; min-width: 0">
            <p style="margin: 0 0 2px; font-size: 13px; font-weight: 500; color: ${c.ink}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">${keyword}</p>
            <p style="margin: 0; font-size: 11px; color: ${c.muted}">${meta}</p>
          </div>
          <span style="flex: none; font-family: ${mono}; font-size: 13px; color: ${c.body}">${from} → <strong style="color: ${c.ink}">${to}</strong></span>
          <span style="flex: none; width: 58px; text-align: right">${delta(change, dir)}</span>
        </div>`;

/** Alert row: coloured rule, type label, keyword, evidence, position change. */
export const alertRow = ({ type, tone, keyword, detail, right }) => {
  const fg = tone === "up" ? c.up : tone === "warn" ? c.warn : c.down;
  const bg = tone === "up" ? c.upBg : tone === "warn" ? c.warnBg : c.downBg;
  return `        <div style="display: flex; align-items: center; gap: 14px; padding: 13px 14px; margin-bottom: 8px; background: ${bg}; border-left: 3px solid ${fg}; border-radius: 0 8px 8px 0">
          <div style="flex: 1; min-width: 0">
            <p style="margin: 0 0 4px; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: ${fg}">${type}</p>
            <p style="margin: 0 0 3px; font-size: 14px; font-weight: 600; color: ${c.ink}">${keyword}</p>
            <p style="margin: 0; font-size: 11px; color: ${c.muted}">${detail}</p>
          </div>
          <span style="flex: none; font-family: ${mono}; font-size: 14px; font-weight: 600; color: ${fg}">${right}</span>
        </div>`;
};

export const button = (label) => `        <div style="padding: 26px 0 0">
          <a href="#" style="display: inline-block; padding: 12px 24px; background: ${c.ink}; border-radius: 8px; color: #ffffff; font-size: 14px; font-weight: 500; text-decoration: none">${label}</a>
        </div>`;

export const footNote = (text) => `        <p style="margin: 22px 0 0; padding-top: 16px; border-top: 1px solid ${c.hair}; font-size: 12px; line-height: 1.5; color: ${c.muted}">${text}</p>`;

/** A four-column email table. First column flexes, the rest are fixed-width
 *  and right-aligned. Maps to <mj-table>. Cells after the first are raw HTML —
 *  use num/dim/chg below. */
export const dataTable = ({ cols, rows }) => `        <div style="display: flex; align-items: center; gap: 12px; padding: 9px 0 7px; border-bottom: 1px solid ${c.hair}">
${cols
  .map(
    (col, i) => `          <span style="${i === 0 ? "flex: 1; min-width: 0" : `flex: none; width: ${col.w}px; text-align: right`}; font-size: 10px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; white-space: nowrap; color: ${c.muted}">${col.label}</span>`,
  )
  .join("\n")}
        </div>
${rows
  .map(
    (row) => `        <div style="display: flex; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid ${c.hair}">
          <span style="flex: 1; min-width: 0; font-size: 13px; font-weight: 500; color: ${c.ink}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap">${row[0]}</span>
${row
  .slice(1)
  .map(
    (cell, i) => `          <span style="flex: none; width: ${cols[i + 1].w}px; text-align: right">${cell}</span>`,
  )
  .join("\n")}
        </div>`,
  )
  .join("\n")}`;

/** Primary figure in a table cell. */
export const num = (v) => `<span style="font-family: ${mono}; font-size: 14px; font-weight: 600; color: ${c.ink}">${v}</span>`;
/** Secondary figure — volume, impressions. */
export const dim = (v) => `<span style="font-family: ${mono}; font-size: 12px; color: ${c.muted}">${v}</span>`;
/** Signed change. `dir` is "up" | "down" | null. */
export const chg = (v, dir) => `<span style="font-family: ${mono}; font-size: 12px; font-weight: 600; color: ${dir === "up" ? c.up : dir === "down" ? c.down : c.muted}">${v}</span>`;

/** Source band — marks where the numbers stop coming from SERP tracking and
 *  start coming from Search Console. Colour matches the dashboard's GSC band. */
export const sourceBand = ({ name, color, meta }) => `        <div style="display: flex; align-items: center; gap: 9px; padding: 10px 12px; margin-bottom: 14px; background: ${c.page}; border-left: 3px solid ${color}; border-radius: 0 8px 8px 0">
          <span style="flex: 1; min-width: 0">
            <span style="display: block; font-size: 13px; font-weight: 600; color: ${c.ink}">${name}</span>
            <span style="display: block; margin-top: 2px; font-size: 11px; color: ${c.muted}">${meta}</span>
          </span>
        </div>`;

/** Two-by-two metric grid — used for the four Search Console figures, which
 *  do not fit the three-across SERP rhythm at 456px. */
export const statGrid = (cells) => `        <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 22px">
${cells
  .map(
    (s) => `          <div style="padding: 12px 14px; background: ${c.page}; border-radius: 8px">
            <p style="margin: 0 0 5px; font-size: 11px; color: ${c.muted}">${s.label}</p>
            <p style="margin: 0 0 3px; font-family: ${mono}; font-size: 19px; font-weight: 600; color: ${c.ink}">${s.value}</p>
            <p style="margin: 0; font-family: ${mono}; font-size: 12px; font-weight: 600; color: ${s.dir === "up" ? c.up : s.dir === "down" ? c.down : c.muted}">${s.delta}</p>
          </div>`,
  )
  .join("\n")}
        </div>`;
