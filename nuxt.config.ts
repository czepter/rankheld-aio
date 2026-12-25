import {
  nestedCheckoutOxcOptions,
  nestedCheckoutRolldownOptions,
} from "./scripts/nested-checkout.mjs";
import { apiRateLimiter } from "./scripts/api-rate-limit.mjs";

// The MCP transport, OAuth 2.0 endpoints and their discovery documents are
// machine-to-machine JSON/OAuth routes contacted by clients such as Claude.
// nuxt-security runs with browser-oriented defaults on every route, which
// actively breaks these flows:
//   - `xssValidator` rewrites JSON-RPC bodies (tool-call arguments contain
//     `<`, `>`, `&`, quotes and URLs) and answers legitimate calls with 400.
//   - `rateLimiter` / `requestSizeLimiter` throttle programmatic traffic.
//   - strict `Cross-Origin-Resource-Policy`/CSP headers hinder cross-origin
//     discovery of the `.well-known` metadata during connect.
// We keep transport-level HTTPS/HSTS from the app but relax these per-route so
// the 401 `WWW-Authenticate` challenge and OAuth handshake reach the client.
const mcpRouteSecurity = {
  security: {
    xssValidator: false as const,
    requestSizeLimiter: false as const,
    rateLimiter: false as const,
    corsHandler: {
      origin: "*",
      // Annotated rather than left to inference: a bare array literal widens to
      // `string[]`, and nuxt-security types `methods` as `HTTPMethod[]`, so the
      // widened form stopped assigning when the dependency update pulled in the
      // newer h3 method union. A literal union keeps the check meaningful — a
      // typo here would still be caught, which `as string[]` would not do.
      methods: ["GET", "HEAD", "POST", "OPTIONS"] as (
        "GET" | "HEAD" | "POST" | "OPTIONS"
      )[],
    },
    headers: {
      crossOriginResourcePolicy: "cross-origin" as const,
      crossOriginEmbedderPolicy: false as const,
      contentSecurityPolicy: false as const,
    },
  },
};

// Same JSON-RPC relaxations as `mcpRouteSecurity`, minus the wildcard CORS and
// the loosened cross-origin headers — the admin transport is contacted by
// server-side/CLI MCP clients (holding ADMIN_MCP_TOKEN or an OAuth token for an
// admin user, e.g. a Claude connector), never by a browser doing cross-origin
// discovery. The OAuth discovery/authorize/token endpoints it relies on are the
// shared ones covered by `mcpRouteSecurity` above.
const adminMcpRouteSecurity = {
  security: {
    xssValidator: false as const,
    requestSizeLimiter: false as const,
    rateLimiter: false as const,
  },
};

export default defineNuxtConfig({
  // Tests live next to the code they cover, which puts them inside the
  // directories Nitro scans for route handlers — so every `server/api/**`
  // test file was registered as a real API route. 73 of them shipped in the
  // production bundle (`/api/__tests__/health.itest`,
  // `/api/admin/__tests__/worker-task-events.characterization.itest`, …),
  // dragging `vitest` into `.output/server/node_modules` with them.
  //
  // The failure mode differs by build. In production each route is a lazy
  // chunk, so only that route 500s when its module-scope `vi.mock()` throws.
  // In dev everything is one module, so the same throw aborts the whole
  // bundle and EVERY route dies with "Cannot access 'health_get$1' before
  // initialization" — the dev server was unusable.
  //
  // Excluding them from the scan is what keeps test code out of the served
  // surface. Vitest finds its own files through vitest.config.ts and is
  // unaffected.
  ignore: [
    "**/__tests__/**",
    "**/*.test.ts",
    "**/*.itest.ts",
    "**/*.characterization.itest.ts",
  ],
  routeRules: {
    "/mcp": mcpRouteSecurity,
    "/api/mcp": mcpRouteSecurity,
    "/api/mcp/**": mcpRouteSecurity,
    "/api/oauth/**": mcpRouteSecurity,
    // The admin MCP transport needs the same JSON-RPC relaxations, but NOT the
    // wildcard CORS above: it is operator-only, authenticated by a bearer
    // (static token or admin-user OAuth token), and the browser-facing OAuth
    // handshake lives on the shared /api/oauth/** and .well-known routes.
    // Leaving `corsHandler` at the app default keeps the transport same-origin.
    "/api/admin/mcp": adminMcpRouteSecurity,
    "/.well-known/oauth-protected-resource": mcpRouteSecurity,
    "/.well-known/oauth-protected-resource/**": mcpRouteSecurity,
    "/.well-known/oauth-authorization-server": mcpRouteSecurity,
    // The OAuth consent screen submits a top-level HTML form POST to
    // /api/oauth/consent, whose CSRF guard validates the Origin/Referer. The
    // app-wide nuxt-security default `Referrer-Policy: no-referrer` strips the
    // Referer, and some browsers (Firefox) omit Origin on same-origin form-POST
    // navigations — leaving the guard nothing to validate ("Untrusted request
    // origin"). Emit a same-origin Referer here so the guard always has a
    // trustworthy signal; cross-origin navigations still leak only the origin.
    // The invitation token is in the path: no share image and no indexing, so
    // the token is not repeated in further URLs.
    "/invite/**": { ogImage: false, robots: false },
    "/en/invite/**": { ogImage: false, robots: false },
    // A share link holds its token in the path too, and its page carries the
    // shared figures: never stored, so a revoked link leaves no copy behind.
    "/s/**": {
      ogImage: false,
      robots: false,
      headers: { "cache-control": "private, no-store" },
    },
    "/en/s/**": {
      ogImage: false,
      robots: false,
      headers: { "cache-control": "private, no-store" },
    },
    // The public share route limits per IP and per link itself. nuxt-security's
    // limiter would put every server-side render without a forwarded address
    // into one shared bucket. It takes no query parameters, so there is nothing
    // for the XSS check to refuse.
    "/api/share/**": {
      security: {
        rateLimiter: false as const,
        xssValidator: false as const,
      },
    },
    "/oauth-consent": {
      security: {
        headers: { referrerPolicy: "strict-origin-when-cross-origin" as const },
      },
    },
    // DataForSEO delivers finished tasks as gzip-compressed JSON: the request
    // carries `content-type: application/json` AND `content-encoding: gzip`.
    // nuxt-security's body-reading middleware (xssValidator, requestSizeLimiter)
    // runs before the route and calls h3's `readBody()`, which trusts the
    // content-type, never decompresses, and hands raw gzip bytes to the JSON
    // parser — answering every real postback with 400 "Invalid JSON body"
    // before the handler is reached. The handler itself gunzips correctly
    // (server/api/serp/postback/[secret].post.ts); it just never ran.
    //
    // The route is unauthenticated by design and guarded by a secret path
    // segment, so it is also excluded from the per-IP rate limiter: DataForSEO
    // delivers in bursts from its own address range, and a throttled postback
    // is a silently dropped SERP result.
    "/api/serp/postback/**": {
      security: {
        xssValidator: false as const,
        requestSizeLimiter: false as const,
        rateLimiter: false as const,
      },
    },
    // nuxt-security's default limiter is browser-oriented: 150 requests per
    // 5 minutes per IP. The admin dashboard polls several endpoints and one
    // operator on one IP exceeded it within seconds, so legitimate use was
    // answered with 429 (and reported as an error). These routes carry their
    // own authentication and authorization; the limiter here is a crude
    // flood guard, not the access control, so give it a ceiling a real
    // session cannot hit while still bounding an unauthenticated flood.
    "/api/**": {
      security: {
        rateLimiter: apiRateLimiter,
      },
    },
  },
  modules: [
    "@pinia/nuxt",
    "pinia-plugin-persistedstate/nuxt",
    "@nuxtjs/tailwindcss",
    "@nuxtjs/color-mode",
    "@vee-validate/nuxt",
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
    // The CSS names these through --serif/--sans/--mono, so they are marked
    // global; @nuxt/fonts self-hosts them, nothing loads from a third party.
    families: [
      { weights: [400], name: "Source Serif 4", global: true },
      { weights: [400, 500, 600, 700], name: "Hanken Grotesk", global: true },
      { weights: [400, 500], name: "DM Mono", global: true },
    ],
  },
  // Dark is the default look. Light follows the system setting, and the header
  // switch stores an explicit choice that overrides it.
  colorMode: {
    preference: "system",
    fallback: "dark",
    classSuffix: "",
    // The module stores the preference on the first load, click or not. Under
    // its default key, browsers still hold the "dark" the old default put
    // there, which would override a light system. Hence an own key.
    storageKey: "rankheld-color-mode",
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
      // NUXT_PUBLIC_LEGAL_IMPRINT_URL / NUXT_PUBLIC_LEGAL_PRIVACY_URL
      legalImprintUrl: "",
      legalPrivacyUrl: "",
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
  nitro: {
    externals: {
      inline: ["@modelcontextprotocol/sdk"],
    },
    // Raw DataForSEO payloads used to be a `serpRaw` mount here, reached via the
    // `useStorage` auto-import. Nitro inlines this config at build time, so the
    // worker bundle (no Nitro runtime) never had it and silently dropped every
    // payload it imported. The client now lives in
    // server/infra/serp-raw-storage.ts, which both entry points import directly.
  },
  imports: {
    dirs: ["types"],
  },
  vite: {
    oxc: nestedCheckoutOxcOptions,
    optimizeDeps: {
      rolldownOptions: nestedCheckoutRolldownOptions,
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
