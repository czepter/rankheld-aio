# ADR-007: Adaptive rendering detection — raw HTTP for static sites, Browserless for dynamic

## Status

Accepted (2026-05-28)

## Context

- Browserless calls launch a Chrome instance — expensive (~300–1000ms cold, 100–500ms warm; JS exec + page render on top)
- Most of the web is SSR/SSG: initial HTML is complete (title, meta, redirects via HTTP 30x). Raw `fetch()` sees exactly what Google's crawler sees
- CSR sites (React/Vue SPAs without SSR) genuinely need a browser: empty `<div id="app">`, redirects via `window.location` in JS, content materialized post-mount
- Using Browserless for every status check is ~10–100× more expensive than raw HTTP for the majority case

## Decision

- Two new columns control adaptive routing:
  - `projects.renderingMode ∈ {'auto', 'static', 'dynamic'}` (default `'auto'`)
  - `pages.renderingMode ∈ {'static', 'dynamic'} | null` (null = inherit from project)
- New worker `project:rendering-detect` runs on project create, on root-URL change, and weekly (drift detection):
  - Samples 3–5 URLs from the project's sitemap (or root + first-discovered pages)
  - For each: fetches with `undici` AND with Browserless `/content`, compares: body text length ratio (<50% raw/JS → likely dynamic), `<title>` presence in raw, meta description presence in raw, final-URL match after redirects
  - Decision rule: ≥3/5 static signals → `'static'`; ≥3/5 dynamic → `'dynamic'`; mixed → leave `'auto'` (continues using Browserless safely)
  - Updates `projects.renderingDetectedAt` for observability
- Status-check dispatcher resolves rendering mode per page: per-page override > project setting > safe fallback (Browserless when `'auto'` and detection inconclusive)
- **Lighthouse runs always use Browserless** regardless of mode — accurate CWV measurement _is_ the JS render

## Consequences

### Accepted

- ~95% reduction in Browserless time for status checks on static-mode projects
- Faster status-check pipeline (sub-second per page) for the majority case
- Two-level setting allows per-page override for mixed-mode sites (SSG marketing + CSR app)

### Forfeited

- Risk of misclassifying a CSR site as static and missing a JS-driven redirect → silent data quality bug
- Detection adds a worker and sampling overhead at project create

### Mitigations

- Conservative default: `'auto'` falls back to Browserless when uncertain (false positives over silent misses)
- Suspicion check (P3+): if raw fetch returns 200 with empty body / no title / very small HTML, upgrade `pages.renderingMode = 'dynamic'` for next cycle
- Weekly drift detection catches stack migrations (Next.js Pages → App Router with CSR, etc.)

## Alternatives Considered

- **Always Browserless**: 10–100× wasted compute for the majority static-mode case. Rejected.
- **Always raw fetch**: Broken for CSR sites; misses JS redirects. Rejected.
- **Per-page detection at every check**: Doubles the cost (fetch with both methods every time). Rejected.

## Related

- [ADR-004](./ADR-004-dedicated-workers-process.md) — the worker that runs detection
- [../../superpowers/specs/2026-05-28-cwv-browserless-design.md](../../superpowers/specs/2026-05-28-cwv-browserless-design.md) — status-check dispatcher and detection job
