# Design canvas — Bereich-Dashboards

Source for the multi-artboard design canvas behind
`docs/superpowers/plans/2026-08-26-dashboard-redesign.md`.

Four artboards — Overall Performance, Search Console, SERP Tracking, OnPage —
drawn against the app's real tokens (`app/assets/css/tailwind.css`) so the
mockups and the shipped UI cannot drift on colours, spacing or type.

## What is source, what is output

| Path | |
| --- | --- |
| `build.mjs` | emits all four artboards — **the** source |
| `shell.mjs`, `ui.mjs`, `icons.mjs`, `chart.mjs`, `chart2.mjs`, `timeline.mjs` | shared markup and inline-SVG helpers |
| `_shell.css` | the dark-theme token block, copied from the app |
| `canvas.json` | artboard positions, frame sizes, sticky notes |
| `*.dc.html` | **generated** — gitignored |
| `rankheld-performance-dashboards.html` | **generated**, ~2.7 MB with the editor embedded — gitignored |

## Rebuild

```bash
node design/build.mjs
```

Then re-seed and publish the canvas with the Claude Design skill's
`seed-canvas.mjs` helper (it takes `--template`, `--artboard` per artboard and
`--canvas canvas.json`).

## Frame heights are a manual number

`canvas.json` sets each artboard's frame in CSS pixels, and the frame **crops**
— it does not scale. Content taller than `h` is cut off with no warning. The
values carry deliberate slack; surplus frame just paints the artboard's
background, which is the harmless failure. After adding a card, raise `h`.

## Not in `.prettierignore` by accident

`design/` is excluded from Prettier on purpose: formatting the seeded page
rewrites the state block that carries the artboards and leaves an unparsable
canvas.
