const S = (d, extra = "") =>
  `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;

export const icon = {
  chartLine: S('<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>'),
  layout: S(
    '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  ),
  search: S('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
  fileText: S(
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v5h5"/><path d="M8 13h8"/><path d="M8 17h5"/>',
  ),
  tags: S('<path d="M9 4H4v5l9 9 5-5-9-9Z"/><circle cx="7.5" cy="7.5" r="1"/>'),
  trendingUp: S('<path d="M22 7 13.5 15.5l-5-5L2 17"/><path d="M16 7h6v6"/>'),
  keyRound: S(
    '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 8-8 2.3 2.3-1.5 1.5-2-2"/>',
  ),
  folderTree: S(
    '<path d="M3 4h4l1.5 2H14v5H3z"/><path d="M3 15h4l1.5 2H14v5H3z"/><path d="M17 8.5h4M17 19.5h4"/>',
  ),
  swords: S(
    '<path d="M14.5 17.5 21 11l-2-2-6.5 6.5"/><path d="M9.5 17.5 3 11l2-2 6.5 6.5"/><path d="m5.5 21 3-3M18.5 21l-3-3"/>',
  ),
  settings2: S(
    '<path d="M20 7H10"/><path d="M14 17H4"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  ),
  map: S(
    '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  ),
  gauge: S('<path d="m12 14 4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>'),
  note: S(
    '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M7 9h10M7 13h6"/>',
  ),
  panelLeft: S(
    '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  ),
  sliders: S(
    '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3"/><path d="M1 14h6M9 8h6M17 16h6"/>',
  ),
  gear: S(
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  ),
  shield: S('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'),
  bars: S('<path d="M18 20V10M12 20V4M6 20v-4"/>'),
  upRight: S(
    '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
    'style="width:12px;height:12px"',
  ),
  alert: S(
    '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  ),
  plus: S('<path d="M12 5v14M5 12h14"/>', 'style="width:13px;height:13px"'),
  chevronRight: S('<path d="m9 18 6-6-6-6"/>', 'style="width:14px;height:14px"'),
  globe: S(
    '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z"/>',
  ),
  ellipsis: S('<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>'),
  users: S(
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  ),
  history: S('<path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/>'),
  banknote: S(
    '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  ),
  calendarClock: S(
    '<path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h6"/><path d="M16 2v4M8 2v4M3 10h18"/><circle cx="17.5" cy="17.5" r="4.5"/><path d="M17.5 15.5V17.5l1.5 1"/>',
  ),
  refresh: S('<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>'),
  play: S('<path d="M6 4.5v15l13-7.5z"/>'),
  arrowLeft: S('<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>'),
  sun: S(
    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  ),
  copy: S(
    '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  ),
  chevronDown: S('<path d="m6 9 6 6 6-6"/>', 'style="width:14px;height:14px"'),
  x: S('<path d="M18 6 6 18M6 6l12 12"/>', 'style="width:14px;height:14px"'),
  chevronLeft: S('<path d="m15 18-6-6 6-6"/>', 'style="width:14px;height:14px"'),
  chevronsUpDown: S('<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>', 'style="width:14px;height:14px"'),
  check12: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.5 3 3 6-7"/></svg>`,
};

export const caret = (dir) =>
  dir === "up"
    ? `<svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M5 1.5 9 8H1z"/></svg>`
    : dir === "down"
      ? `<svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M5 8.5 1 2h8z"/></svg>`
      : `<svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><rect x="1" y="4.2" width="8" height="1.6" rx="0.8"/></svg>`;
