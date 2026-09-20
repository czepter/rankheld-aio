# Design canvas — Admin Control Plane

Artboards for `/admin`: the six routes that exist in `app/pages/admin/`,
drawn against the same token and component layer as `design/` (see the
README one level up — `_shell.css` is shared, not copied).

| Path | |
| --- | --- |
| `build.mjs` | emits all six artboards in both themes — **the** source |
| `canvas.json` | artboard positions and the sticky note |
| `*.dc.html`, `*.light.dc.html` | **generated** — gitignored |

```bash
node design/admin/build.mjs
```

The shell differs from the product app and is passed to `page()` as
parameters, not forked: `brand` (shield, "Control Plane / Operations"),
`foot` (only "Zurück zur App"), `right` (back-link plus theme and language
toggles) and `note` (the build stamp instead of a sync time).

Two cards on the Übersicht board are a proposal, not current behaviour:
**Queues** and **Nächste Läufe**. The numbers already exist behind the admin
MCP (`admin_list_queues`, `admin_list_schedules`); the page just doesn't
show them yet. Everything else mirrors a route as it stands.
