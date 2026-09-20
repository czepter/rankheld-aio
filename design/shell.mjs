import { readFileSync } from "node:fs";
import { icon } from "./icons.mjs";

const CSS = readFileSync(new URL("./_shell.css", import.meta.url), "utf8");
const LIGHT = readFileSync(new URL("./_light.css", import.meta.url), "utf8");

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
  {
    key: "project-settings",
    label: "Projekt-Einstellungen",
    icon: icon.sliders,
  },
  { key: "account", label: "Settings", icon: icon.gear },
  { key: "admin", label: "Admin", icon: icon.shield },
];

const navItem = (item, active) =>
  `<a href="#" class="navitem${item.key === active ? " is-active" : ""}">${item.icon}<span>${item.label}</span></a>`;

const BRAND = { icon: icon.bars, name: "rankheld", sub: "SEO Dashboard" };

const PROJECT = {
  name: "rankheld.com",
  /* /dashboard used to hang in the sidebar footer as "Properties". It is the
     project list, so it belongs in the switcher that leaves a project. */
  others: ["kundenprojekt-a.de", "shop.beispiel.at"],
};

const projectMenu = (project) => `
        <div class="menu">
          <p class="menulabel">Properties</p>
          <a href="#" class="menuitem is-active">${icon.globe}<span>${project.name}</span><span class="tick">${icon.check12}</span></a>
${project.others
  .map((o) => `          <a href="#" class="menuitem">${icon.globe}<span>${o}</span></a>`)
  .join("\n")}
          <div class="menusep"></div>
          <a href="#" class="menuitem">${icon.panelLeft}<span>Alle Properties</span></a>
          <a href="#" class="menuitem">${icon.plus}<span>Property hinzufügen</span></a>
        </div>`;

const projectSwitch = (project) =>
  project
    ? `
      <div class="sideswitch">
        <a href="#" class="projectswitch${project.open ? " is-open" : ""}">
          <span class="pmark">${icon.globe}</span>
          <span class="pname">${project.name}</span>
          <span class="pchev">${icon.chevronsUpDown}</span>
        </a>${project.open ? projectMenu(project) : ""}
      </div>`
    : "";

const sidebar = (active, nav, brand, foot, note, project) => `
    <aside class="sidebar">
      <div class="sidebrand">
        <span class="logo">${brand.icon}</span>
        <span style="min-width:0">
          <span class="brandname">${brand.name}</span>
          <span class="brandsub">${brand.sub}</span>
        </span>
      </div>
${projectSwitch(project)}
      <nav class="sidescroll">
${nav
  .map(
    (g) => `        <div class="navgroup">
          <p class="navlabel">${g.label}</p>
${g.items.map((i) => `          ${navItem(i, active)}`).join("\n")}
        </div>`,
  )
  .join("\n")}
      </nav>
      <div class="navfoot">
${foot.map((i) => `        ${navItem(i, active)}`).join("\n")}
        <p class="syncnote">${note}</p>
      </div>
    </aside>`;

/* Breadcrumb mirrors the sidebar: the group the active item sits in,
   then the item itself. Nothing to keep in sync by hand. */
const crumbs = (active, nav, crumb, foot = FOOT) => {
  const group = [...nav, { label: "EINSTELLUNGEN", items: foot }].find((g) =>
    g.items.some((i) => i.key === active),
  );
  const item = group && group.items.find((i) => i.key === active);
  const CASED = { onpage: "OnPage", serp: "SERP", gsc: "GSC", cwv: "CWV" };
  const label = (t) =>
    t
      .toLowerCase()
      .split(" ")
      .map((w) => CASED[w] ?? w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  const leaf = crumb ?? (item ? item.label : "Übersicht");
  const parent = group ? label(group.label) : "Dashboard";
  /* A one-item group repeats itself in the trail; show the leaf alone. */
  return parent === leaf
    ? `<nav class="crumbs"><span class="leaf">${leaf}</span></nav>`
    : `<nav class="crumbs">
        <span>${parent}</span>
        <span class="sep">${icon.chevronRight}</span>
        <span class="leaf">${leaf}</span>
      </nav>`;
};

const DEFAULT_RIGHT = `<span class="avatar">CZ</span>`;

const topbar = (active, nav, crumb, right, foot) => `
    <header class="topbar">
      <span class="btn btn-ghost btn-sm btn-icon">${icon.panelLeft}</span>
      <span class="vdiv"></span>
      ${crumbs(active, nav, crumb, foot)}
      <span style="flex:1"></span>
      ${right}
    </header>`;

export const page = ({
  active,
  nav = NAV,
  width,
  height,
  head = "",
  crumb,
  brand = BRAND,
  project = PROJECT,
  projectOpen = false,
  foot = FOOT,
  note = "Zuletzt aktualisiert: heute, 06:12",
  right = DEFAULT_RIGHT,
  theme = "dark",
  content,
}) => `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <title>rankheld — ${active}</title>
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700&family=DM+Mono:wght@400;500&display=swap">
  <style>
${CSS}${theme === "light" ? LIGHT : ""}
  </style>
</helmet>
<div class="app" style="width: ${width}px; min-height: ${height}px; background: var(--background)">
${sidebar(active, nav, brand, foot, note, project && { ...project, open: projectOpen })}
${topbar(active, nav, crumb, right, foot)}
  <main class="main">
${head}
${content}
  </main>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${width},"height":${height}}}'>
class Component extends DCLogic {
  renderVals() {
    return {};
  }
}
</script>
</body>
</html>
`;

export const pagehead = ({
  eyebrow,
  title,
  actions,
}) => `    <div class="pagehead">
      <div style="min-width:0">
        <h1 class="pagetitle">${title}</h1>
        <p class="eyebrow">${eyebrow}</p>
      </div>
      <div class="headactions">
${actions.map((a) => `        ${a}`).join("\n")}
      </div>
    </div>`;

export const chip = (k, v) =>
  `<span class="filterchip"><span class="k">${k}</span> ${v}</span>`;

export const titleFor = (t) => t;
