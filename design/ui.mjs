import { caret, icon } from "./icons.mjs";

export const delta = (text, dir) =>
  `<span class="tiledelta ${dir}">${caret(dir)}<span>${text}</span></span>`;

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
    ? ` style="background:#1a1a1a;box-shadow:inset 0 3px 0 ${color}"`
    : "";
  const box = selectable
    ? `<span class="box" style="border-color:${color};background:${selected ? color : "transparent"};color:#151515">${selected ? icon.check12 : ""}</span>`
    : "";
  return `<div class="tile"${style}>
            <div class="tilehead">${box}<p class="tilelabel">${label}</p></div>
            <p class="tileval">${value}${unit ? `<span style="margin-left:4px;font-size:14px;font-weight:400;color:var(--mutedfg)">${unit}</span>` : ""}</p>
            ${deltaText ? delta(deltaText, dir) : ""}
            ${note ? `<p style="margin:0;font-size:10px;color:rgba(160,160,160,.7)">${note}</p>` : ""}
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
        <div style="display:grid;grid-template-columns:180px minmax(0,1fr)">
          <div style="display:flex;flex-direction:column;justify-content:center;gap:6px;padding:12px 16px;border-right:1px solid var(--border);background:#101010">
            <div style="display:flex;align-items:center;gap:8px">
              <span class="dot" style="background:${color}"></span>
              <span style="font-size:13px;font-weight:600">${name}</span>
            </div>
            <p style="margin:0;font-size:11px;color:var(--mutedfg)">${meta}</p>
            <a href="${href}" style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:500">${cta} ${icon.upRight}</a>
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

export const badge = (text, color) =>
  `<span class="badge" style="background:${color}1f;color:${color}">${text}</span>`;

export const table = ({ head, rows }) => `<table>
          <thead><tr>${head
            .map(
              (h) =>
                `<th${h.align === "right" ? ' style="text-align:right"' : h.align === "center" ? ' style="text-align:center"' : ""}>${h.label}</th>`,
            )
            .join("")}</tr></thead>
          <tbody>
${rows
  .map(
    (r) =>
      `            <tr>${r
        .map(
          (c, i) =>
            `<td${head[i].align === "right" ? ' class="num"' : head[i].align === "center" ? ' style="text-align:center"' : ""}>${c}</td>`,
        )
        .join("")}</tr>`,
  )
  .join("\n")}
          </tbody>
        </table>`;
