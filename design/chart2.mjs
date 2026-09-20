const VIS =
  "56.0,90.5 94.7,90.2 133.5,93.8 172.2,90.9 211.0,85.8 249.7,87.6 288.4,88.7 327.2,82.6 365.9,85.8 404.7,81.9 443.4,83.7 482.1,81.9 520.9,82.6 559.6,74.7 598.4,80.8 637.1,80.1 675.9,77.6 714.6,77.6 753.3,70.7 792.1,71.4 830.8,71.8 869.6,72.9 908.3,68.2 947.0,69.6 985.8,62.8 1024.5,68.2 1063.3,62.4 1102.0,63.5";
const POS =
  "56.0,142.0 94.7,133.0 133.5,131.2 172.2,134.8 211.0,133.0 249.7,125.8 288.4,122.2 327.2,127.6 365.9,129.4 404.7,116.8 443.4,120.4 482.1,124.0 520.9,120.4 559.6,115.0 598.4,118.6 637.1,109.6 675.9,115.0 714.6,111.4 753.3,107.8 792.1,104.2 830.8,104.2 869.6,97.0 908.3,102.4 947.0,100.6 985.8,89.8 1024.5,98.8 1063.3,95.2 1102.0,88.0";

const TICKS = [
  [56.0, "01.08"],
  [211.0, "05.08"],
  [365.9, "09.08"],
  [520.9, "13.08"],
  [675.9, "17.08"],
  [830.8, "21.08"],
  [985.8, "25.08"],
];
const GRID = [16, 70, 124, 178, 232];

export const serpChart =
  () => `<svg viewBox="0 0 1152 268" width="100%" role="img" aria-label="Sichtbarkeit und durchschnittliche Position über 28 Tage">
          <g stroke="var(--border-subtle)" stroke-width="1">
${GRID.map((y) => `            <line x1="56" y1="${y}" x2="1102" y2="${y}"/>`).join("\n")}
          </g>
          <g fill="var(--muted-foreground)" font-size="11" font-family="Archivo, system-ui, sans-serif" style="font-variant-numeric:tabular-nums">
${["60", "45", "30", "15", "0"].map((l, i) => `            <text x="48" y="${GRID[i] + 3}" text-anchor="end">${l}</text>`).join("\n")}
${["8,0", "11,0", "14,0", "17,0", "20,0"].map((l, i) => `            <text x="1110" y="${GRID[i] + 3}">${l}</text>`).join("\n")}
${TICKS.map(([x, l]) => `            <text x="${x}" y="252" text-anchor="middle">${l}</text>`).join("\n")}
          </g>
          <polyline points="${POS}" fill="none" stroke="var(--ser-amber)" stroke-width="2" stroke-dasharray="5 4" stroke-linejoin="round" stroke-linecap="round"/>
          <polyline points="${VIS}" fill="none" stroke="var(--src-serp)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
          <circle cx="1102" cy="63.5" r="3.5" fill="var(--src-serp)"/>
          <circle cx="1102" cy="88.0" r="3.5" fill="var(--ser-amber)"/>
        </svg>`;

const PAGES =
  "44.0,73.0 89.8,70.7 135.6,65.0 181.5,62.5 227.3,63.6 273.1,62.5 318.9,61.0 364.7,57.9 410.5,55.6 456.4,49.9 502.2,51.6 548.0,45.6";
const ERRS =
  "44.0,55.0 89.8,56.2 135.6,58.5 181.5,67.6 227.3,67.6 273.1,71.0 318.9,72.1 364.7,75.6 410.5,80.1 456.4,82.4 502.2,77.8 548.0,81.3";
const MTICKS = [
  [44.0, "30.06"],
  [135.6, "14.07"],
  [227.3, "28.07"],
  [318.9, "11.08"],
  [410.5, "18.08"],
  [502.2, "25.08"],
];

export const onpageMini =
  () => `<svg viewBox="0 0 584 168" width="100%" role="img" aria-label="Crawl-Historie: erreichbare Seiten und HTTP-Fehler">
          <g stroke="var(--border-subtle)" stroke-width="1">
            <line x1="44" y1="14" x2="548" y2="14"/>
            <line x1="44" y1="52" x2="548" y2="52"/>
            <line x1="44" y1="90" x2="548" y2="90"/>
            <line x1="44" y1="128" x2="548" y2="128"/>
          </g>
          <g fill="var(--muted-foreground)" font-size="11" font-family="Archivo, system-ui, sans-serif" style="font-variant-numeric:tabular-nums">
            <text x="36" y="17" text-anchor="end">1.400</text>
            <text x="36" y="55" text-anchor="end">1.267</text>
            <text x="36" y="93" text-anchor="end">1.133</text>
            <text x="36" y="131" text-anchor="end">1.000</text>
            <text x="556" y="17">100</text>
            <text x="556" y="55">67</text>
            <text x="556" y="93">33</text>
            <text x="556" y="131">0</text>
${MTICKS.map(([x, l]) => `            <text x="${x}" y="150" text-anchor="middle">${l}</text>`).join("\n")}
          </g>
          <polyline points="${ERRS}" fill="none" stroke="#f87171" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
          <polyline points="${PAGES}" fill="none" stroke="var(--src-onpage)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        </svg>`;

const OP_PAGES =
  "56.0,48.2 94.7,45.5 133.5,46.9 172.2,44.7 211.0,45.9 249.7,45.0 288.4,43.9 327.2,44.2 365.9,43.6 404.7,42.5 443.4,41.3 482.1,40.8 520.9,41.8 559.6,41.5 598.4,39.0 637.1,39.1 675.9,40.4 714.6,39.9 753.3,38.8 792.1,39.0 830.8,37.4 869.6,36.2 908.3,36.5 947.0,35.4 985.8,35.1 1024.5,33.9 1063.3,33.3 1102.0,33.7";
const OP_ERR =
  "56.0,163.6 94.7,156.4 133.5,170.8 172.2,163.6 211.0,167.2 249.7,163.6 288.4,152.8 327.2,163.6 365.9,145.6 404.7,156.4 443.4,145.6 482.1,142.0 520.9,138.4 559.6,156.4 598.4,156.4 637.1,149.2 675.9,145.6 714.6,142.0 753.3,145.6 792.1,145.6 830.8,127.6 869.6,138.4 908.3,131.2 947.0,142.0 985.8,134.8 1024.5,124.0 1063.3,124.0 1102.0,131.2";

export const onpageChart =
  () => `<svg viewBox="0 0 1152 268" width="100%" role="img" aria-label="Erreichbare Seiten und HTTP-4xx-Fehler über 28 Tage">
          <g stroke="var(--border-subtle)" stroke-width="1">
${GRID.map((y) => `            <line x1="56" y1="${y}" x2="1102" y2="${y}"/>`).join("\n")}
          </g>
          <g fill="var(--muted-foreground)" font-size="11" font-family="Archivo, system-ui, sans-serif" style="font-variant-numeric:tabular-nums">
${["1.400", "1.050", "700", "350", "0"].map((l, i) => `            <text x="48" y="${GRID[i] + 3}" text-anchor="end">${l}</text>`).join("\n")}
${["60", "45", "30", "15", "0"].map((l, i) => `            <text x="1110" y="${GRID[i] + 3}">${l}</text>`).join("\n")}
${TICKS.map(([x, l]) => `            <text x="${x}" y="252" text-anchor="middle">${l}</text>`).join("\n")}
          </g>
          <polyline points="${OP_ERR}" fill="none" stroke="var(--ser-magenta)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
          <polyline points="${OP_PAGES}" fill="none" stroke="var(--src-onpage)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
          <circle cx="1102" cy="33.7" r="3.5" fill="var(--src-onpage)"/>
          <circle cx="1102" cy="131.2" r="3.5" fill="var(--ser-magenta)"/>
        </svg>`;
