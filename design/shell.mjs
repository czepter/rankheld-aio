import { readFileSync } from "node:fs";
import { icon } from "./icons.mjs";

const CSS = readFileSync(new URL("./_shell.css", import.meta.url), "utf8");

const NAV = [
  {
    label: "DASHBOARD",
    items: [{ key: "overview", label: "Performance", icon: icon.chartLine }],
  },
  {
    label: "SEARCH CONSOLE",
    items: [
      { key: "gsc", label: "Übersicht", icon: icon.layout },
      { key: "gsc-queries", label: "Suchanfragen", icon: icon.search },
      { key: "gsc-pages", label: "Seiten", icon: icon.fileText },
      { key: "gsc-groups", label: "Keyword-Gruppen", icon: icon.tags },
    ],
  },
  {
    label: "SERP TRACKING",
    items: [
      { key: "serp", label: "Übersicht", icon: icon.layout },
      { key: "serp-rankings", label: "Rankings", icon: icon.trendingUp },
      { key: "serp-keywords", label: "Keywords", icon: icon.keyRound },
      { key: "serp-groups", label: "Gruppen", icon: icon.folderTree },
      { key: "serp-competitors", label: "Competitors", icon: icon.swords },
      { key: "serp-settings", label: "Einstellungen", icon: icon.settings2 },
    ],
  },
  {
    label: "ONPAGE",
    items: [
      { key: "onpage", label: "Übersicht", icon: icon.layout },
      { key: "onpage-pages", label: "Seiten", icon: icon.fileText },
      { key: "onpage-groups", label: "Seitengruppen", icon: icon.folderTree },
      { key: "onpage-sitemaps", label: "Sitemaps", icon: icon.map },
      { key: "onpage-cwv", label: "Core Web Vitals", icon: icon.gauge },
    ],
  },
  {
    label: "ANNOTATIONEN",
    items: [{ key: "annotations", label: "Annotationen", icon: icon.note }],
  },
];

const FOOT = [
  { key: "properties", label: "Properties", icon: icon.panelLeft },
  {
    key: "project-settings",
    label: "Projekt-Einstellungen",
    icon: icon.sliders,
  },
  { key: "account", label: "Settings", icon: icon.gear },
];

const navItem = (item, active) =>
  `<a href="#" class="navitem${item.key === active ? " is-active" : ""}">${item.icon}${item.label}</a>`;

const sidebar = (active) => `
    <aside class="sidebar">
      <nav style="display:flex;flex-direction:column;flex:1">
${NAV.map(
  (g) => `        <div class="navgroup">
          <p class="navlabel">${g.label}</p>
${g.items.map((i) => `          ${navItem(i, active)}`).join("\n")}
        </div>`,
).join("\n")}
      </nav>
      <p class="syncnote">Zuletzt aktualisiert: heute, 06:12</p>
      <div class="navfoot">
${FOOT.map((i) => `        ${navItem(i, active)}`).join("\n")}
      </div>
    </aside>`;

const topbar = `
    <header class="topbar">
      <span class="logo">${icon.bars}</span>
      <span class="brandname">rankheld</span>
      <span class="vdiv"></span>
      <a href="#" class="projchip">rankheld.com ${icon.upRight}</a>
      <span style="flex:1"></span>
      <span class="avatar">CZ</span>
    </header>`;

export const page = ({
  active,
  width,
  height,
  head,
  content,
}) => `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <style>
${CSS}
  </style>
</helmet>
<div class="app" style="width: ${width}px; min-height: ${height}px; background: var(--bg)">
${topbar}
${sidebar(active)}
  <main class="main">
${head}
${content}
  </main>
</div>
</x-dc>
</body>
</html>
`;

export const pagehead = ({
  eyebrow,
  title,
  actions,
}) => `    <div class="pagehead">
      <div style="min-width:0">
        <p class="eyebrow">${eyebrow}</p>
        <h1 class="pagetitle">${title}</h1>
      </div>
      <div class="headactions">
${actions.map((a) => `        ${a}`).join("\n")}
      </div>
    </div>`;

export const chip = (k, v) =>
  `<span class="filterchip"><span class="k">${k}</span> ${v}</span>`;

export const titleFor = (t) => t;
