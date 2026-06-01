export default defineNuxtConfig({
  modules: [
    "@pinia/nuxt",
    "pinia-plugin-persistedstate/nuxt",
    "@nuxtjs/tailwindcss",
    "@nuxtjs/color-mode",
    "@vee-validate/nuxt",
    "@nuxtjs/fontaine",
    "vue-sonner/nuxt",
    "nuxt-vitalizer",
    "nuxt-security",
    "nuxt-ai-ready",
    "@nuxt/eslint",
    "@nuxtjs/i18n",
    "@vueuse/nuxt",
    "@nuxt/hints",
    "shadcn-nuxt",
    "@nuxt/image",
    "@nuxt/fonts",
    "@nuxtjs/seo",
    "@nuxt/icon",
    "@nuxt/a11y",
    "nuxt-svgo",
  ],
  compatibilityDate: "2026-03-22",
  fonts: {
    families: [
      { weights: [400, 500, 600], name: "Inter", global: true },
      { weights: [400, 700], name: "Inconsolata", global: true },
    ],
  },
  colorMode: {
    preference: "dark",
    fallback: "dark",
    classSuffix: "",
  },
  runtimeConfig: {
    betterAuthSecret: "",
    smtpHost: "",
    smtpPort: "",
    smtpUser: "",
    smtpPass: "",
    smtpSecure: "",
    mailFrom: "",
    databaseUrl: "",
    public: {
      betterAuthUrl: "",
      visualPrototypeBypass: false,
    },
  },
  aiReady: {
    llmsTxt: {
      sections: [
        {
          title: "Pages",
          description: "Application routes and pages",
          links: [
            {
              title: "Home",
              href: "/",
              description:
                "Main landing page with external links to Nuxt, Shadcn, and GitHub. Includes package.json display and example form.",
            },
            {
              title: "Login",
              href: "/login",
              description: "Email + password sign-in page.",
            },
            {
              title: "Register",
              href: "/register",
              description: "Account creation. Triggers verification email.",
            },
            {
              title: "Account",
              href: "/account",
              description:
                "Signed-in user self-service: change name, email, password, sign out.",
            },
            {
              title: "Admin Dashboard",
              href: "/admin",
              description: "Admin-only dashboard with KPI cards.",
            },
            {
              title: "Admin Users",
              href: "/admin/users",
              description:
                "Paginated/searchable users data-table (admin-only).",
            },
            {
              title: "Error",
              href: "/error",
              description: "Error page displaying HTTP status code.",
            },
          ],
        },
        {
          title: "Layout Components",
          description: "Core layout components for page structure",
          links: [
            {
              title: "Header",
              href: "/components/layout/header",
              description:
                "Fixed header with navigation menu, logo, color mode toggle, language switcher dropdown, user menu, and mobile responsive sheet menu.",
            },
            {
              title: "Footer",
              href: "/components/layout/footer",
              description:
                "Footer with logo, social media links, navigation links, and copyright year.",
            },
            {
              title: "Logo",
              href: "/components/layout/logo",
              description: "Logo component with link to home page.",
            },
            {
              title: "Admin Layout",
              href: "/layouts/admin",
              description: "Persistent left sidebar + top bar for admin pages.",
            },
          ],
        },
        {
          title: "State Management",
          description: "Pinia stores for application state",
          links: [
            {
              title: "Link Groups Store",
              href: "/stores/link-groups",
              description:
                "Pinia store managing general navigation links and social media links.",
            },
          ],
        },
        {
          title: "Authentication & Data",
          description: "Server-side auth and database layer",
          links: [
            {
              title: "Better Auth",
              href: "/",
              description:
                "Email + password authentication with email verification, password reset, sessions. First registered user is promoted to admin.",
            },
            {
              title: "Drizzle ORM",
              href: "/",
              description:
                "Database access layer. Dialect auto-detected from DATABASE_URL: file:/sqlite: uses better-sqlite3, postgres: uses postgres-js.",
            },
            {
              title: "Email (Nodemailer + vue-email)",
              href: "/",
              description:
                "Transactional email via Nodemailer SMTP. Templates are Vue components rendered server-side by @vue-email/render.",
            },
          ],
        },
        {
          title: "Internationalization",
          description: "Multi-language support.",
          links: [
            {
              title: "German (de)",
              href: "/",
              description:
                "Default language. Translations for site name, descriptions, navigation, color modes, error messages, auth flows, account page, admin UI, and email subjects.",
            },
            {
              title: "English (en)",
              href: "/en",
              description:
                "Secondary language. Complete translation coverage for all UI strings.",
            },
          ],
        },
        {
          title: "Core Technologies",
          description: "Main framework and language",
          links: [
            {
              title: "Nuxt",
              href: "/",
              description:
                "Vue based full-stack framework with file-based routing, auto-imports, server-side rendering, and hybrid rendering modes.",
            },
            {
              title: "Vue",
              href: "/",
              description:
                "Progressive JavaScript framework with Composition API, reactive refs, computed properties, and template syntax.",
            },
            {
              title: "TypeScript",
              href: "/",
              description:
                "Typed superset of JavaScript with strict typeCheck enabled.",
            },
          ],
        },
        {
          title: "Deployment",
          description: "Deployment platforms and configuration",
          links: [
            {
              title: "Node.js",
              href: "/",
              description:
                "Default Nitro Node.js preset. Deploy anywhere that runs Node (PM2, systemd, Docker, Render, Fly, Railway, etc.).",
            },
            {
              title: "Package Manager",
              href: "/",
              description: "pnpm via Corepack (packageManager field pinned).",
            },
          ],
        },
        {
          title: "Project Scripts",
          description: "Available pnpm scripts",
          links: [
            {
              title: "pnpm dev",
              href: "/",
              description: "Start development server with hot reload.",
            },
            {
              title: "pnpm build",
              href: "/",
              description: "Build for production.",
            },
            {
              title: "pnpm generate",
              href: "/",
              description: "Generate static site.",
            },
            {
              title: "pnpm preview",
              href: "/",
              description: "Preview production build locally.",
            },
            {
              title: "pnpm lint:fix",
              href: "/",
              description:
                "Run ESLint with --fix, Prettier write, and typecheck.",
            },
            {
              title: "pnpm db:generate",
              href: "/",
              description:
                "Generate Drizzle migrations from schema for the active dialect.",
            },
            {
              title: "pnpm db:migrate",
              href: "/",
              description:
                "Apply pending migrations to the configured database.",
            },
            {
              title: "pnpm db:studio",
              href: "/",
              description: "Open Drizzle Studio against the database.",
            },
          ],
        },
      ],
      notes: [
        "Contributing: This is an open source boilerplate project. Fork the repository, create a feature branch, commit changes, and open a Pull Request.",
        "License: MIT License - see LICENSE file for details.",
      ],
    },
    contentSignal: {
      aiInput: true,
      search: true,
    },
    runtimeSync: true,
    indexNow: true,
    cron: true,
  },
  i18n: {
    baseUrl: process.env.NUXT_PUBLIC_APP_URL,
    defaultLocale: "de",
    locales: [
      {
        language: "de-DE",
        name: "Deutsch",
        file: "de.ts",
        code: "de",
      },
      {
        language: "en-US",
        name: "English",
        file: "en.ts",
        code: "en",
      },
    ],
  },
  ogImage: process.env.OG_IMAGE_SECRET
    ? {
        security: {
          secret: process.env.OG_IMAGE_SECRET,
          strict: true,
        },
      }
    : {},
  robots: {
    blockNonSeoBots: true,
  },
  veeValidate: {
    componentNames: {
      Field: "VeeField",
    },
  },
  typescript: {
    typeCheck: true,
  },
  imports: {
    dirs: ["types"],
  },
  devtools: {
    enabled: true,
  },
  icon: {
    mode: "svg",
  },
  shadcn: {
    prefix: "",
  },
});
