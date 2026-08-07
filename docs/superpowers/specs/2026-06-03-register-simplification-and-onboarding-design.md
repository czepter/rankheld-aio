# Register Simplification & First-Run Onboarding — Design

Date: 2026-06-03

## Goal

1. Reduce registration to **email + password only**; derive the user's display name from the email.
2. Add a **first-run onboarding wizard** that walks a new user through creating their first project, connecting Google Search Console, and selecting the best-fit GSC property.

## Decisions (confirmed)

- Register fields: **email + password only** (drop `name` and `confirmPassword`).
- Onboarding trigger: **auto-redirect** authenticated users with **0 projects** to `/onboarding`.
- GSC connect is **required to finish** the wizard (no skip inside the flow).
- Onboarding is a **dedicated wizard** entry page; it reuses the existing project + GSC OAuth endpoints and the `gsc-select` page.
- Architecture **A**: the project row is created in step 1 and serves as the persisted state across the full-page Google OAuth redirect.

## Flow

```
register (email+password) → verify email → /dashboard
  └─ auth middleware: 0 projects → redirect /onboarding

/onboarding (layout: auth, stepper)
  Step 1  enter project URL  → POST /api/projects → { cuid }
  Step 2  "Connect GSC"      → window.location = /api/gsc/oauth-start?projectCuid={cuid}
            └─ Google consent → /api/gsc/oauth-callback (existing)
                 └─ creates gscConnection
                 └─ redirect /project/{cuid}/gsc-select?connectionId=N&onboarding=1
  Step 3  gsc-select (best-fit preselected) → POST gsc-connect → backfill queued
            └─ onboarding=1 → redirect /project/{cuid}
```

## Components

### 1. Register (`app/pages/register.vue`)

- Schema → `{ email: z.string().email(), password: z.string().min(8).max(128) }`. Remove `name`, `confirmPassword`, the `.refine`.
- Remove the Name and Confirm-password `VeeField` blocks.
- `deriveName(email)`: take local-part (before `@`), split on `.`, `_`, `-`, `+`; drop empties; title-case each token; join with space. Fallback to raw local-part if result empty. Examples: `chr.zepter@gmail.com` → `Chr Zepter`; `bob@x.com` → `Bob`.
- `signUp.email({ name: deriveName(values.email), email, password, locale, callbackURL })`.
- Live as `app/utils/derive-name.ts` (auto-imported, unit-testable).

### 2. Project count endpoint (`server/api/projects/count.get.ts`)

- Auth-gated. Returns `{ count: number }` via a cheap `count()` over `projects` for the user. Avoids the heavy joins in `index.get.ts` for the middleware check.

### 3. Onboarding redirect (`app/middleware/auth.ts`)

- After session confirmed, and **only** when the target path is not already `/onboarding` (locale-aware suffix check): fetch `/api/projects/count`; if `count === 0`, `navigateTo(localePath('/onboarding'))`.
- `/onboarding` page guards against the loop by being excluded from the count-redirect.
- Skips in visual-prototype mode (consistent with existing guard).

### 4. Onboarding wizard (`app/pages/onboarding.vue`)

- `definePageMeta({ middleware: 'auth', layout: 'auth' })`.
- Local `step` ref (1 = project, 2 = connect). Stepper header: `1 Projekt · 2 Google verbinden · 3 Property`.
- Step 1: URL input (required) + optional name; submit → `POST /api/projects` → store `cuid`, advance to step 2.
- Step 2: explanatory copy + button → `window.location.href = /api/gsc/oauth-start?projectCuid={cuid}`. (Property selection — step 3 — happens on `gsc-select` after the OAuth round-trip.)
- Reuses `prototype-card` styling, consistent with auth pages.

### 5. Best-fit preselect (`server/api/gsc/connections/[id]/sites.get.ts`)

- Accept optional `?projectCuid=`. When present and owned by the user, load `project.rootUrl`, compute `findMatchingGscSite(sites, rootUrl)`, return `suggestedSiteUrl: string | null` alongside `sites`.
- Reuses the existing (currently unused) `findMatchingGscSite` util.

### 6. gsc-select onboarding-aware (`app/pages/project/[project]/gsc-select.vue`)

- Pass `projectCuid` to the sites fetch; preselect `suggestedSiteUrl ?? verifiedSites[0]`.
- Read `?onboarding=1`. When set, after a successful connect redirect to `/project/{cuid}` (unchanged target today, but make the intent explicit) and use onboarding-flavored success copy.

## i18n

- Remove register-only dead keys if unused elsewhere: keep `fields.name`/`placeholders.name` (used by account settings?) — verify before deleting; otherwise leave. Remove nothing that other pages reference.
- Add `auth.onboarding.*` (de/en): `title`, `heading`, `subheading`, `step1/2/3` labels, URL field label/placeholder, connect CTA, connect explainer.

## Error handling

- Register: existing toast on `signUp` error path unchanged.
- Onboarding step 1: toast on project-create failure (mirror dashboard create form).
- OAuth failures already handled by callback redirects (`?gsc=` query). gsc-select shows existing error states.

## Testing

- `derive-name.test.ts`: separators, `+` tags, digits, single-char, empty local-part fallback, casing.
- `sites.get` test: returns `suggestedSiteUrl` matching best fit for a given `projectCuid`; `null` when no match.
- `count.get` test: returns correct count, 401 unauth.
- (UI) gsc-select preselect: suggested wins over first verified site.

## Out of scope (YAGNI)

- Resumable wizard / `onboardedAt` tracking. Abandoning after step 1 leaves a pending project; user lands on dashboard next login and can connect GSC from the project page.
- Multi-property selection. One property per onboarding pass.
