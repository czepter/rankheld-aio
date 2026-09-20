import { caret, icon } from "./icons.mjs";

export const delta = (text, dir) =>
  `<span class="tiledelta"><span class="${dir}" style="display:inline-flex;align-items:center;gap:4px">${caret(dir)}${text}</span></span>`;

/* shadcn Card + admincn KPI: marker box and value share the first line,
   the label sits under them, the delta last. */
export const tile = ({
  label,
  value,
  unit,
  deltaText,
  dir = "flat",
  note,
  selectable = false,
  selected = false,
  color = "var(--primary)",
}) => {
  const style = selected
    ? ` style="background:var(--secondary);box-shadow:inset 2px 0 0 ${color}"`
    : "";
  const box = selectable
    ? `<span class="box" style="border-color:${color};background:${selected ? color : "transparent"};color:var(--primary-foreground)">${selected ? icon.check12 : ""}</span>`
    : "";
  return `<div class="tile"${style}>
            <div class="tilehead">${box}<p class="tileval">${value}${unit ? `<span style="margin-left:4px;font-size:13px;font-weight:400;color:var(--muted-foreground)">${unit}</span>` : ""}</p></div>
            <p class="tilelabel">${label}</p>
            ${deltaText ? delta(deltaText, dir) : ""}
            ${note ? `<p style="margin:0;font-size:12px;color:var(--muted-foreground)">${note}</p>` : ""}
          </div>`;
};

export const band = ({
  name,
  color,
  meta,
  href = "#",
  cta,
  cols,
  tiles,
}) => `<div class="card">
        <div style="display:grid;grid-template-columns:200px minmax(0,1fr)">
          <div style="display:flex;flex-direction:column;justify-content:center;gap:6px;padding:16px 20px;border-right:1px solid var(--border);background:var(--surface-2)">
            <div style="display:flex;align-items:center;gap:8px">
              <span class="dot" style="background:${color}"></span>
              <span style="font-size:15px;font-weight:600;letter-spacing:-0.01em">${name}</span>
            </div>
            <p style="margin:0;font-size:12px;color:var(--muted-foreground)">${meta}</p>
            <a href="${href}" class="morelink" style="display:inline-flex;align-items:center;gap:4px">${cta} ${icon.upRight}</a>
          </div>
          <div class="hair" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">
${tiles.map((t) => `            ${t}`).join("\n")}
          </div>
        </div>
      </div>`;

export const seg = (items, activeIndex) =>
  `<div class="seg">${items
    .map(
      (l, i) =>
        `<span class="segbtn${i === activeIndex ? " is-active" : ""}">${l}</span>`,
    )
    .join("")}</div>`;

export const pills = (items, activeIndex) =>
  `<span class="pillset">${items
    .map(
      (l, i) =>
        `<span class="pill${i === activeIndex ? " is-active" : ""}">${l}</span>`,
    )
    .join("")}</span>`;

/* shadcn Badge. A colour makes it the tinted variant, otherwise secondary. */
export const badge = (text, color) =>
  color
    ? `<span class="badge" style="background:color-mix(in srgb, ${color} 12%, transparent);color:${color}">${text}</span>`
    : `<span class="badge badge-secondary">${text}</span>`;

const align = (a) =>
  a === "right"
    ? ' style="text-align:right"'
    : a === "center"
      ? ' style="text-align:center"'
      : "";

const cellClass = (a) =>
  a === "right" ? ' class="num"' : a === "center" ? ' style="text-align:center"' : "";

export const table = ({ head, rows, foot }) => `<table>
          <thead><tr>${head.map((h) => `<th${align(h.align)}>${h.label}</th>`).join("")}</tr></thead>
          <tbody>
${rows
  .map(
    (r) =>
      `            <tr>${r
        .map((c, i) => `<td${cellClass(head[i].align)}>${c}</td>`)
        .join("")}</tr>`,
  )
  .join("\n")}
          </tbody>
        </table>${
          foot
            ? `
        <div class="tablefoot"><span>${foot}</span><span style="display:flex;gap:4px">
          <span class="btn btn-outline btn-sm">Zurück</span>
          <span class="btn btn-outline btn-sm">Weiter</span>
        </span></div>`
            : ""
        }`;
