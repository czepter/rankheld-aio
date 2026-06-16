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
  app: {
    head: {
      link: [
        { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
        {
          rel: "icon",
          type: "image/x-icon",
          href: "/favicon.ico",
          sizes: "48x48",
        },
        { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      ],
    },
  },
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

  site: {
    // Canonical/OG base URL plus a non-i18n fallback site name. The localized
    // `%siteName` shown in the title template is sourced from each locale's
    // `nuxtSiteConfig` key (i18n integration takes precedence over this name).
    name: "rankheld",
    url: process.env.BETTER_AUTH_URL,
  },
  i18n: {
    baseUrl: process.env.BETTER_AUTH_URL,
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
    typeCheck: process.env.NUXT_DEV_TYPECHECK === "1",
  },
  imports: {
    dirs: ["types"],
  },
  vite: {
    optimizeDeps: {
      include: [
        "@internationalized/date",
        "@vee-validate/zod",
        "better-auth/client/plugins",
        "better-auth/vue",
        "class-variance-authority",
        "clsx",
        "reka-ui",
        "tailwind-merge",
        "zod",
      ],
    },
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
