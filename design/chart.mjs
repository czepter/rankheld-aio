const CLICKS =
  "56.0,102.9 94.7,105.7 133.5,99.8 172.2,158.5 211.0,160.1 249.7,93.9 288.4,86.3 327.2,83.5 365.9,95.2 404.7,78.1 443.4,157.6 482.1,156.6 520.9,72.1 559.6,85.2 598.4,77.9 637.1,81.6 675.9,78.9 714.6,146.2 753.3,143.1 792.1,60.8 830.8,59.8 869.6,68.8 908.3,57.8 947.0,57.7 985.8,142.8 1024.5,135.9 1063.3,58.6 1102.0,44.6";
const IMPR =
  "56.0,82.2 94.7,83.9 133.5,81.7 172.2,140.4 211.0,144.8 249.7,76.7 288.4,70.5 327.2,79.2 365.9,77.5 404.7,65.8 443.4,139.4 482.1,138.4 520.9,65.1 559.6,62.5 598.4,67.5 637.1,62.1 675.9,62.3 714.6,133.7 753.3,130.6 792.1,51.1 830.8,54.7 869.6,52.6 908.3,47.4 947.0,56.3 985.8,127.1 1024.5,125.6 1063.3,45.5 1102.0,40.1";

const TICKS = [
  [56.0, "01.08"],
  [211.0, "05.08"],
  [365.9, "09.08"],
  [520.9, "13.08"],
  [675.9, "17.08"],
  [830.8, "21.08"],
  [985.8, "25.08"],
];
const ANN = [
  [404.7, "Relaunch /pricing"],
  [869.6, "Core Update"],
];

const GRID = [16, 70, 124, 178, 232];
const LEFT = ["2.000", "1.500", "1.000", "500", "0"];
const RIGHT = ["60 Tsd.", "45 Tsd.", "30 Tsd.", "15 Tsd.", "0"];

export const overviewChart =
  () => `<svg viewBox="0 0 1152 268" width="100%" role="img" aria-label="Verlauf Klicks und Impressionen, 28 Tage">
          <g stroke="var(--border-subtle)" stroke-width="1">
${GRID.map((y) => `            <line x1="56" y1="${y}" x2="1102" y2="${y}"/>`).join("\n")}
          </g>
          <g fill="var(--muted-foreground)" font-size="11" font-family="Archivo, system-ui, sans-serif" style="font-variant-numeric:tabular-nums">
${GRID.map((y, i) => `            <text x="48" y="${y + 3}" text-anchor="end">${LEFT[i]}</text>`).join("\n")}
${GRID.map((y, i) => `            <text x="1110" y="${y + 3}">${RIGHT[i]}</text>`).join("\n")}
${TICKS.map(([x, l]) => `            <text x="${x}" y="252" text-anchor="middle">${l}</text>`).join("\n")}
          </g>
${ANN.map(
  ([x, l]) => `          <g>
            <line x1="${x}" y1="16" x2="${x}" y2="232" stroke="var(--accent-ink)" stroke-width="1" stroke-dasharray="3 3" opacity="0.55"/>
            <rect x="${x - 4}" y="6" width="8" height="8" rx="2" fill="var(--accent-ink)"/>
            <text x="${x + 8}" y="14" fill="var(--accent-ink)" font-size="10" font-weight="600">${l}</text>
          </g>`,
).join("\n")}
          <polyline points="${IMPR}" fill="none" stroke="var(--ser-violet)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
          <polyline points="${CLICKS}" fill="none" stroke="var(--src-gsc)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
          <circle cx="1102" cy="40.1" r="3.5" fill="var(--ser-violet)"/>
          <circle cx="1102" cy="44.6" r="3.5" fill="var(--src-gsc)"/>
        </svg>`;

/* compact single-series chart, viewBox 0 0 560 168 */
export const miniChart = ({
  points,
  color,
  gridLabels,
  xLabels,
  inverted,
}) => `<svg viewBox="0 0 560 168" width="100%" role="img" aria-label="Verlauf">
          <g stroke="var(--border-subtle)" stroke-width="1">
            <line x1="44" y1="14" x2="548" y2="14"/>
            <line x1="44" y1="52" x2="548" y2="52"/>
            <line x1="44" y1="90" x2="548" y2="90"/>
            <line x1="44" y1="128" x2="548" y2="128"/>
          </g>
          <g fill="var(--muted-foreground)" font-size="11" font-family="Archivo, system-ui, sans-serif" style="font-variant-numeric:tabular-nums">
${gridLabels.map((l, i) => `            <text x="36" y="${17 + i * 38}" text-anchor="end">${l}</text>`).join("\n")}
${xLabels.map(([x, l]) => `            <text x="${x}" y="150" text-anchor="middle">${l}</text>`).join("\n")}
          </g>
          <polyline points="${points}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${inverted ? ' stroke-dasharray="0"' : ""}/>
        </svg>`;
