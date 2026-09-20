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

## The visual layer is shadcn-vue

`_shell.css` is the whole design system: shadcn variable names (`--background`,
`--card`, `--muted-foreground`, `--sidebar-accent`, …) carrying the values from
the `.dark` block of `app/assets/css/tailwind.css`, plus a component layer that
mirrors the shadcn-vue primitives the app already has installed — Sidebar,
Breadcrumb, Button, Badge, Card, Table, Tabs, ToggleGroup.

Structure follows the AdminCN admin template: the sidebar owns the full height
and carries the brand block, the header sits inside the inset with a breadcrumb
derived from the nav, and the page title lives in the content column.

Rules the artboards keep:

| | |
| --- | --- |
| radius | `--radius: 0.5rem` → `sm 4px` for every control, badge and chip; `lg 8px` for cards |
| type | Archivo for everything, DM Mono only for URLs, paths and HTTP codes |
| numbers | `font-variant-numeric: tabular-nums`, never a monospace face |
| headers | sentence case — no uppercase, no letter-spacing tricks |

Short aliases (`--bg`, `--fg`, `--mutedfg`) stay defined so the inline styles in
`build.mjs` keep resolving; new markup should use the shadcn names.

## Both themes, every board

`build.mjs` writes each artboard twice: `X.dc.html` in the dark theme and
`X.light.dc.html` in the light one. The only difference between them is that
the light build appends `_light.css`, which redefines the token values — no
rule and no markup is duplicated.

The light greys are neutral: `#fafafa` ground, `#ffffff` cards, the zinc ramp
that `components.json` already names as the base colour. They deliberately do
**not** copy the app's current `:root`, which is a warm sand (`#f8f8f3`,
`#eeeee6`). Dark still mirrors the app exactly. Syncing the app's light block
to these values is a separate change and has not been made.

Two things do not simply invert, so they carry their own tokens:

- `--accent-ink`, the accent at text contrast. Dark can letter chart
  annotations in `--primary`; on white, `#c6cc00` is unreadable.
- `--src-*` and `--ser-*`, the series colours. The dark-theme values sit near
  3:1 on white and they label text, not just lines, so the light theme uses
  darker ones.

Tints are `color-mix(in srgb, <token> 12%, transparent)`, never a hex with an
alpha suffix — a `var()` cannot carry one.

## Rebuild

```bash
node design/build.mjs
node design/pages/build.mjs
node design/admin/build.mjs
```

The admin control plane has its own folder and README: `design/admin/`.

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
