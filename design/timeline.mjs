import { icon } from "./icons.mjs";

const KIND = {
  crawl: { color: "var(--src-onpage)", icon: icon.map },
  discovery: { color: "var(--src-onpage)", icon: icon.fileText },
  status: { color: "var(--destructive)", icon: icon.alert },
  cwv: { color: "var(--warning)", icon: icon.gauge },
  render: { color: "var(--muted-foreground)", icon: icon.settings2 },
  error: { color: "var(--destructive)", icon: icon.alert },
  ok: { color: "var(--success)", icon: icon.check12 },
};

const dayHead = (
  label,
  meta,
) => `<div style="display:flex;align-items:center;gap:10px;padding:9px 16px;background:var(--surface-2);border-bottom:1px solid var(--border)">
            <span style="font-size:12px;font-weight:600;color:var(--fg)">${label}</span>
            <span style="flex:1;height:1px;background:var(--border)"></span>
            <span style="font-size:11px;color:var(--mutedfg)">${meta}</span>
          </div>`;

const entry = ({ time, kind, title, detail, badgeText, hidden, last }) => {
  const k = KIND[kind];
  return `<div style="display:grid;grid-template-columns:62px 20px minmax(0,1fr);align-items:start;padding:0 16px">
            <span style="padding:12px 0;font-variant-numeric:tabular-nums;font-size:12px;color:var(--mutedfg)">${time}</span>
            <span style="position:relative;align-self:stretch;display:flex;justify-content:center">
              <span style="position:absolute;top:0;bottom:0;width:1px;background:var(--border)${last ? ";bottom:auto;height:19px" : ""}"></span>
              <span style="position:relative;margin-top:15px;width:9px;height:9px;border-radius:999px;background:${k.color};box-shadow:0 0 0 3px var(--card)"></span>
            </span>
            <div style="padding:12px 0 12px 10px;min-width:0${last ? "" : ";border-bottom:1px solid rgba(65,65,65,.35)"}">
              <div style="display:flex;align-items:center;gap:8px">
                <span style="color:${k.color};display:inline-flex">${k.icon}</span>
                <span style="font-size:13px;font-weight:500">${title}</span>
                ${badgeText ? `<span class="badge" style="border-color:color-mix(in srgb, ${k.color} 25%, transparent);background:color-mix(in srgb, ${k.color} 10%, transparent);color:${k.color}">${badgeText}</span>` : ""}
              </div>
              ${detail ? `<p style="margin:5px 0 0 24px;font-size:12px;color:var(--mutedfg);line-height:1.45">${detail}</p>` : ""}
              ${hidden ? `<p style="margin:5px 0 0 24px;font-size:11px;color:rgba(160,160,160,.7)">${hidden}</p>` : ""}
            </div>
          </div>`;
};

export const timeline = (days) =>
  days
    .map(
      (d, di) =>
        `${dayHead(d.label, d.meta)}
${d.entries
  .map((e, i) =>
    entry({
      ...e,
      last: i === d.entries.length - 1 && di === days.length - 1,
    }),
  )
  .join("\n")}`,
    )
    .join("\n");
