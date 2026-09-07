// Emits the ranking-email artboards for the design canvas.
//   node design/emails/build.mjs
import { writeFileSync } from "node:fs";
import {
  c,
  mono,
  email,
  head,
  stats,
  sectionHead,
  card,
  dataTable,
  num,
  dim,
  chg,
  sourceBand,
  statGrid,
  moverRow,
  alertRow,
  button,
  footNote,
} from "./parts.mjs";

const out = (name, html) => {
  writeFileSync(new URL(`./${name}`, import.meta.url), html);
  console.log("wrote", name, html.length);
};

/* ───────────────────── Main.dc.html — Wochenbericht ───────────────────── */

const summaryBody = `${head({
  eyebrow: "Wochenbericht · KW 36",
  title: "Rankings 31.08. – 06.09.2026",
  context: "meinshop.de · SERP-Tracking und Search Console",
})}
${sourceBand({ name: "SERP-Tracking", color: "#34a853", meta: "312 Keywords · Desktop · Deutschland" })}
${stats([
  { label: "Sichtbarkeit", value: "42,8", delta: "+1,9", dir: "up" },
  { label: "Ø Position", value: "14,2", delta: "−0,8 besser", dir: "up" },
  { label: "Keywords in Top 10", value: "87", delta: "+6", dir: "up" },
])}
${sectionHead("Top-Rankings", "beste Positionen")}
${dataTable({
  cols: [
    { label: "Keyword" },
    { label: "Änderung", w: 74 },
    { label: "Position", w: 54 },
    { label: "Volumen", w: 58 },
  ],
  rows: [
    ["laufsocken merino", chg("±0", null), num(1), dim("320")],
    ["wanderschuhe test 2026", chg("+8", "up"), num(3), dim("1.900")],
    ["trekkingstöcke carbon", chg("−1", "down"), num(4), dim("480")],
    ["laufshirt langarm herren", chg("+2", "up"), num(5), dim("760")],
    ["laufschuhe damen sale", chg("+12", "up"), num(6), dim("2.400")],
  ],
})}
        <div style="height: 26px"></div>
${sectionHead("Größte Gewinner", "vs. Vorwoche")}
${moverRow({ keyword: "laufschuhe damen sale", from: 18, to: 6, change: "+12", dir: "up", meta: "Desktop · 2.400 Suchanfragen/Monat" })}
${moverRow({ keyword: "wanderschuhe test 2026", from: 11, to: 3, change: "+8", dir: "up", meta: "Desktop · 1.900 Suchanfragen/Monat" })}
${moverRow({ keyword: "regenjacke wasserdicht", from: 24, to: 17, change: "+7", dir: "up", meta: "Desktop · 880 Suchanfragen/Monat" })}
${moverRow({ keyword: "trekkingrucksack 40l", from: 15, to: 10, change: "+5", dir: "up", meta: "Desktop · 640 Suchanfragen/Monat" })}
        <div style="height: 26px"></div>
${sectionHead("Größte Verluste", "vs. Vorwoche")}
${moverRow({ keyword: "laufschuhe herren", from: 4, to: 17, change: "−13", dir: "down", meta: "Desktop · 5.400 Suchanfragen/Monat" })}
${moverRow({ keyword: "trailrunning schuhe", from: 9, to: 13, change: "−4", dir: "down", meta: "Desktop · 1.200 Suchanfragen/Monat" })}
${moverRow({ keyword: "softshelljacke herren", from: 12, to: 15, change: "−3", dir: "down", meta: "Desktop · 720 Suchanfragen/Monat" })}
        <div style="height: 26px"></div>
${sectionHead("Bewegung an der Schwelle")}
        <div style="display: flex; gap: 8px; padding-top: 12px">
          <div style="flex: 1; padding: 11px 13px; background: ${c.upBg}; border-radius: 8px">
            <p style="margin: 0 0 4px; font-family: ${mono}; font-size: 18px; font-weight: 600; color: ${c.up}">6</p>
            <p style="margin: 0; font-size: 11px; color: ${c.body}">neu in Top 10</p>
          </div>
          <div style="flex: 1; padding: 11px 13px; background: ${c.upBg}; border-radius: 8px">
            <p style="margin: 0 0 4px; font-family: ${mono}; font-size: 18px; font-weight: 600; color: ${c.up}">1</p>
            <p style="margin: 0; font-size: 11px; color: ${c.body}">neu in Top 3</p>
          </div>
          <div style="flex: 1; padding: 11px 13px; background: ${c.downBg}; border-radius: 8px">
            <p style="margin: 0 0 4px; font-family: ${mono}; font-size: 18px; font-weight: 600; color: ${c.down}">2</p>
            <p style="margin: 0; font-size: 11px; color: ${c.body}">Top 10 verlassen</p>
          </div>
        </div>
        <div style="height: 26px"></div>
${sourceBand({ name: "Search Console", color: "#4285f4", meta: "28.08. – 03.09.2026 · vs. Vorwoche" })}
${statGrid([
  { label: "Klicks", value: "3.412", delta: "+12,4 %", dir: "up" },
  { label: "Impressionen", value: "118.940", delta: "+8,1 %", dir: "up" },
  { label: "CTR", value: "2,87 %", delta: "+0,11 pp", dir: "up" },
  { label: "Ø Position", value: "12,4", delta: "−0,8 besser", dir: "up" },
])}
${sectionHead("Top-Suchanfragen", "nach Klicks")}
${dataTable({
  cols: [
    { label: "Suchanfrage" },
    { label: "Klicks", w: 58 },
    { label: "CTR", w: 48 },
    { label: "Ø Pos.", w: 62 },
  ],
  rows: [
    ["laufschuhe herren", num("842"), dim("4,1 %"), chg("6,2 −1,4", "down")],
    ["wanderschuhe test", num("611"), dim("5,8 %"), chg("4,1 +0,9", "up")],
    ["laufschuhe damen sale", num("508"), dim("3,6 %"), chg("7,7 +2,1", "up")],
    ["regenjacke wasserdicht", num("294"), dim("2,4 %"), chg("11,3 +0,6", "up")],
    ["trekkingrucksack", num("187"), dim("2,1 %"), chg("13,8 −0,2", "down")],
  ],
})}
        <div style="height: 26px"></div>
${button("Alle Rankings ansehen")}
${footNote(
  'Du bekommst diese E-Mail, weil der Wochenbericht für <strong style="color: #334155">meinshop.de</strong> aktiv ist. Versand montags, 07:00 Uhr.',
)}`;

out("Main.dc.html", email({ preview: "Sichtbarkeit +1,9 · 87 Keywords in den Top 10", body: summaryBody }));

/* ─────────────────── Alert.dc.html — Ranking-Alarm ─────────────────── */

const alertBody = `${head({
  eyebrow: "Ranking-Alarm · 06.09.2026, 06:12",
  title: "4 Veränderungen bei meinshop.de",
  context: "Aus dem SERP-Lauf von heute Nacht · Desktop · Deutschland",
})}
${alertRow({
  type: "Starker Abfall",
  tone: "down",
  keyword: "laufschuhe herren",
  detail: "Seit gestern · 5.400 Suchanfragen/Monat · /schuhe/laufen/herren",
  right: "4 → 17",
})}
${alertRow({
  type: "Top 10 verlassen",
  tone: "down",
  keyword: "trailrunning schuhe",
  detail: "War 11 Tage in den Top 10 · 1.200 Suchanfragen/Monat",
  right: "9 → 13",
})}
${alertRow({
  type: "Konkurrent überholt",
  tone: "warn",
  keyword: "outdoor jacke damen",
  detail: "konkurrent.de steht jetzt auf 4, du auf 6",
  right: "5 → 6",
})}
${alertRow({
  type: "Neu in Top 3",
  tone: "up",
  keyword: "wanderschuhe test 2026",
  detail: "Erstmals seit Tracking-Start · 1.900 Suchanfragen/Monat",
  right: "6 → 3",
})}
${button("Keywords im Detail ansehen")}
${footNote(
  "Alarme lösen aus bei Sprüngen ab ±10 Positionen, beim Ein- und Austritt aus Top 10 oder Top 3 und wenn ein verfolgter Wettbewerber dich überholt. Höchstens eine Alarm-Mail pro Projekt und Tag.",
)}`;

out("Alert.dc.html", email({ preview: "laufschuhe herren 4 → 17 · 3 weitere Veränderungen", body: alertBody }));

/* ──────────────── States.dc.html — Ruhige Woche + Einzelalarm ──────────── */

const quietBody = `${head({
  eyebrow: "Wochenbericht · KW 37",
  title: "Rankings 07.09. – 13.09.2026",
  context: "meinshop.de · SERP-Tracking und Search Console",
})}
${sourceBand({ name: "SERP-Tracking", color: "#34a853", meta: "312 Keywords · Desktop · Deutschland" })}
${stats([
  { label: "Sichtbarkeit", value: "42,9", delta: "+0,1", dir: null },
  { label: "Ø Position", value: "14,2", delta: "unverändert", dir: null },
  { label: "Keywords in Top 10", value: "87", delta: "±0", dir: null },
])}
${sectionHead("Top-Rankings", "beste Positionen")}
${dataTable({
  cols: [
    { label: "Keyword" },
    { label: "Änderung", w: 74 },
    { label: "Position", w: 54 },
    { label: "Volumen", w: 58 },
  ],
  rows: [
    ["laufsocken merino", chg("±0", null), num(1), dim("320")],
    ["wanderschuhe test 2026", chg("±0", null), num(3), dim("1.900")],
    ["trekkingstöcke carbon", chg("+1", "up"), num(3), dim("480")],
    ["laufshirt langarm herren", chg("±0", null), num(5), dim("760")],
    ["laufschuhe damen sale", chg("−1", "down"), num(7), dim("2.400")],
  ],
})}
        <div style="height: 26px"></div>
        <div style="padding: 22px 20px; background: ${c.page}; border-radius: 8px; text-align: center">
          <p style="margin: 0 0 6px; font-size: 14px; font-weight: 600; color: ${c.ink}">Ruhige Woche</p>
          <p style="margin: 0; font-size: 13px; line-height: 1.5; color: ${c.muted}">Kein Keyword hat sich um mehr als 3 Positionen bewegt und keines hat die Top 10 gewechselt. Das Tracking lief an allen 7 Tagen.</p>
        </div>
        <div style="height: 26px"></div>
${sourceBand({ name: "Search Console", color: "#4285f4", meta: "04.09. – 10.09.2026 · vs. Vorwoche" })}
${statGrid([
  { label: "Klicks", value: "3.398", delta: "−0,4 %", dir: null },
  { label: "Impressionen", value: "119.210", delta: "+0,2 %", dir: null },
  { label: "CTR", value: "2,85 %", delta: "−0,02 pp", dir: null },
  { label: "Ø Position", value: "12,4", delta: "unverändert", dir: null },
])}
${sectionHead("Top-Suchanfragen", "nach Klicks")}
${dataTable({
  cols: [
    { label: "Suchanfrage" },
    { label: "Klicks", w: 58 },
    { label: "CTR", w: 48 },
    { label: "Ø Pos.", w: 62 },
  ],
  rows: [
    ["laufschuhe herren", num("836"), dim("4,0 %"), chg("6,3 −0,1", "down")],
    ["wanderschuhe test", num("620"), dim("5,9 %"), chg("4,0 +0,1", "up")],
    ["laufschuhe damen sale", num("497"), dim("3,5 %"), chg("7,9 −0,2", "down")],
    ["regenjacke wasserdicht", num("301"), dim("2,5 %"), chg("11,2 +0,1", "up")],
    ["trekkingrucksack", num("184"), dim("2,1 %"), chg("13,9 −0,1", "down")],
  ],
})}
        <div style="height: 26px"></div>
${button("Alle Rankings ansehen")}
${footNote(
  'Du bekommst diese E-Mail, weil der Wochenbericht für <strong style="color: #334155">meinshop.de</strong> aktiv ist. Versand montags, 07:00 Uhr.',
)}`;

const singleBody = `${head({
  eyebrow: "Ranking-Alarm · 07.09.2026, 06:09",
  title: "1 Veränderung bei meinshop.de",
  context: "Aus dem SERP-Lauf von heute Nacht · Desktop · Deutschland",
})}
${alertRow({
  type: "Starker Abfall",
  tone: "down",
  keyword: "laufschuhe herren",
  detail: "Zweiter Tag in Folge · 5.400 Suchanfragen/Monat · /schuhe/laufen/herren",
  right: "17 → 31",
})}
${button("Keyword ansehen")}
${footNote(
  "Alarme lösen aus bei Sprüngen ab ±10 Positionen, beim Ein- und Austritt aus Top 10 oder Top 3 und wenn ein verfolgter Wettbewerber dich überholt.",
)}`;

const statesHtml = email({
  preview: "Zwei Randfälle, die den Ton der Serie festlegen",
  w: 1240,
  inner: `  <div style="display: flex; gap: 40px; justify-content: center">
${[
  ["Ruhige Woche — Wochenbericht ohne Bewegung", quietBody],
  ["Einzelner Alarm — kürzeste mögliche Mail", singleBody],
]
  .map(
    ([caption, body]) => `    <div style="width: 520px">
      <p style="margin: 0 0 14px; padding: 0 4px; font-size: 11px; font-weight: 600; color: ${c.muted}">${caption}</p>
${card(body)}
    </div>`,
  )
  .join("\n")}
  </div>`,
});

out("States.dc.html", statesHtml);
