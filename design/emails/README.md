# Design canvas — Ranking-Mails

Source for the artboards behind the weekly ranking summary and the ranking
alert email (`server/emails/templates/rankingSummary.ts` /
`rankingAlert.ts`).

Drawn against the real email envelope — `server/emails/templates/layout.ts`'s
520px MJML body, white card, slate scale — plus `--success` / `--destructive`
from `app/assets/css/tailwind.css`. No third palette.

## What is source, what is output

| Path | |
| --- | --- |
| `build.mjs` | emits all three artboards — **the** source |
| `parts.mjs` | shared markup helpers |
| `canvas.json` | artboard positions, frame sizes, sticky notes |
| `*.dc.html` | **generated** — gitignored |
| `rankheld-ranking-emails.html` | **generated**, ~2.7 MB with the editor embedded — gitignored |

## Rebuild

```bash
node design/emails/build.mjs
```

Then re-seed and publish with the Claude Design skill's `seed-canvas.mjs`.

## The artboards draw flexbox; the templates ship tables

An artboard renders in a browser, an email does not. Every block in
`parts.mjs` has a table-markup counterpart in
`server/emails/templates/ranking-parts.ts` — that file, not this one, is what
Outlook sees. When a block changes here, it changes there too.

## Frame heights are a manual number

`canvas.json` sets each frame in CSS pixels and the frame **crops** — content
taller than `h` is cut off silently. After adding a section, raise `h`.
