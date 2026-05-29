# Rankheld — Nuxt + shadcn Web-Prototype Implementation

**Date:** 2026-05-28  
**Scope:** Full visual overhaul of the existing Nuxt app to match the Web-Prototype design, plus all SEO-tool screens with dummy data.

---

## 1. Design System

### Color Tokens (CSS variables via Tailwind v4)

| Token                  | Value     | Usage                     |
| ---------------------- | --------- | ------------------------- |
| `--background`         | `#000000` | Page background           |
| `--card`               | `#141414` | Surface / card background |
| `--foreground`         | `#ffffff` | Primary text              |
| `--primary`            | `#faff69` | Accent (yellow)           |
| `--primary-foreground` | `#000000` | Text on accent            |
| `--muted`              | `#1e1e1e` | Subtle backgrounds        |
| `--muted-foreground`   | `#888888` | Secondary text            |
| `--border`             | `#2a2a2a` | Borders / dividers        |
| `--destructive`        | `#ff4d4d` | Error / danger            |
| `--success`            | `#4ade80` | Success state             |
| `--warning`            | `#facc15` | Warning state             |

All shadcn component tokens are mapped to these variables. Dark mode is the only mode (no light mode toggle).

### Typography

- **UI Font:** Inter (via `@nuxt/fonts`, already installed)
- **Mono Font:** Inconsolata (via `@nuxt/fonts`)
- Base size: 14px
- Headings: Inter, weight 500–600

---

## 2. Layouts

### `layouts/app.vue` (new — main SEO tool layout)

- 240px fixed left sidebar
- 56px topbar (sticky)
- Main content area fills remaining space
- Sidebar contains: logo, project selector (shown when inside a project), main nav links, bottom: user avatar + settings link
- Topbar: breadcrumb left, date-range picker + action buttons right

### `layouts/auth.vue` (existing — restyle only)

- Centered card on dark background
- Logo above card
- No sidebar/topbar

### `layouts/admin.vue` (existing — restyle only)

- Adapts to new dark theme
- Keeps existing AdminSidebar structure, restyled

### `layouts/default.vue`

- Becomes the `app.vue` layout or redirects to dashboard

---

## 3. Routes

### Auth (restyle existing pages)

| Route              | Page                     | Notes                            |
| ------------------ | ------------------------ | -------------------------------- |
| `/login`           | `app/pages/login.vue`    | Restyle to prototype card design |
| `/register`        | `app/pages/register.vue` | Restyle to prototype card design |
| `/forgot-password` | existing                 | Restyle only                     |
| `/reset-password`  | existing                 | Restyle only                     |
| `/verify-email`    | existing                 | Restyle only                     |

### Account (restyle existing)

| Route      | Page                                                 |
| ---------- | ---------------------------------------------------- |
| `/account` | `app/pages/account/index.vue` — restyle in new theme |

### SEO Tool (new pages, `app.vue` layout)

| Route                                 | File                                               | Screen                      |
| ------------------------------------- | -------------------------------------------------- | --------------------------- |
| `/dashboard`                          | `app/pages/dashboard.vue`                          | Properties/projects list    |
| `/project/[project]`                  | `app/pages/project/[project]/index.vue`            | Project overview — KPI grid |
| `/project/[project]/queries`          | `app/pages/project/[project]/queries.vue`          | Search queries table        |
| `/project/[project]/pages`            | `app/pages/project/[project]/pages/index.vue`      | Pages table                 |
| `/project/[project]/pages/[slug]`     | `app/pages/project/[project]/pages/[slug].vue`     | Page detail                 |
| `/project/[project]/keywords/[query]` | `app/pages/project/[project]/keywords/[query].vue` | Keyword detail              |
| `/project/[project]/cwv`              | `app/pages/project/[project]/cwv.vue`              | Core Web Vitals             |
| `/project/[project]/sitemaps`         | `app/pages/project/[project]/sitemaps.vue`         | Sitemap management          |

### Admin (restyle existing)

| Route               | Notes                            |
| ------------------- | -------------------------------- |
| `/admin`            | Restyle stats cards to new theme |
| `/admin/users`      | Restyle table                    |
| `/admin/users/[id]` | Restyle detail                   |
| `/admin/settings`   | Restyle                          |

---

## 4. Sidebar Navigation

When **not** inside a project (`/dashboard`):

- Logo
- Dashboard (active)
- User avatar + Settings link (bottom)

When **inside a project** (`/project/[project]/*`):

- Logo
- Back to Dashboard
- Project name (selector or label)
- Overview
- Queries
- Pages
- Core Web Vitals
- Sitemaps
- Divider
- User avatar + Settings (bottom)

Active state: accent-colored left border + background highlight.

---

## 5. Dummy Data (`app/data/`)

### `projects.ts`

3–4 dummy projects with: `id`, `name`, `domain`, `verifiedAt`, `clicks`, `impressions`, `avgPosition`, `avgCtr`

### `queries.ts`

20–30 rows: `query`, `clicks`, `impressions`, `ctr`, `position`, `change`

### `pages.ts`

20–30 rows: `url`, `clicks`, `impressions`, `ctr`, `position`

### `cwv.ts`

LCP, FID/INP, CLS values per URL with status (`good` | `needs-improvement` | `poor`)

### `sitemaps.ts`

3–5 sitemaps with: `url`, `submitted`, `discovered`, `indexed`, `status` (`ok` | `warn` | `error`)

All dummy data typed with TypeScript interfaces. Composable `useProjectData(projectId)` returns the relevant subset.

---

## 6. Component Strategy

Reuse existing shadcn components where possible:

- `Button`, `Card`, `Input`, `Label`, `Badge`, `Separator` — restyle via tokens only
- **New components needed:**
  - `AppSidebar.vue` — main nav sidebar
  - `AppTopbar.vue` — 56px topbar with breadcrumb
  - `MetricCard.vue` — KPI card (value + change indicator)
  - `DataTable.vue` — sortable/filterable table wrapper around TanStack Table (already installed)
  - `PropertyCard.vue` — card for `/dashboard` properties list
  - `CwvStatusBadge.vue` — Good/Needs Improvement/Poor badge

---

## 7. Auth Integration

- All new SEO routes protected by existing `auth` middleware
- Redirect to `/login` if unauthenticated
- After login: redirect to `/dashboard`
- No changes to Better Auth server logic

---

## 8. i18n

- New route strings and labels added to both `de.ts` and `en.ts`
- Existing translations untouched
- Default locale remains German (`de`)

---

## 9. Out of Scope

- Real Google Search Console API integration
- Database tables for projects/queries/pages (dummy data only)
- Charts/graphs (placeholder text or static numbers only — no charting library added)
- Admin functional changes
