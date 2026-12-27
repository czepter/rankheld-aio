import { fileURLToPath } from "node:url";
import "dotenv/config";
import { defineConfig } from "vitest/config";
import { nestedCheckoutOxcOptions } from "./scripts/nested-checkout.mjs";

const resolvePath = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

const alias = {
  "#server": resolvePath("./server"),
  "#shared": resolvePath("./shared"),
  "~~": resolvePath("./"),
  "@@": resolvePath("./"),
  "~": resolvePath("./app"),
  "@": resolvePath("./app"),
};

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      reportOnFailure: true,
      reporter: ["text-summary", "text", "html"],
      include: ["server/**/*.ts", "shared/**/*.ts", "app/**/*.ts"],
      exclude: [
        "**/*.test.*",
        "**/*.itest.*",
        "**/__tests__/**",
        "**/__helpers__/**",
        "server/test/**",
        "**/*.d.ts",
      ],
    },
    projects: [
      {
        resolve: {
          alias: {
            ...alias,
            "nitropack/runtime": resolvePath(
              "./server/test/nitropack-runtime-stub.ts",
            ),
          },
        },
        oxc: nestedCheckoutOxcOptions,
        test: {
          name: "unit",
          environment: "node",
          globals: true,
          // Run through Vite, so the alias above reaches what the module
          // imports from Nitro (server/utils/__tests__/api-rate-limit.test.ts).
          server: { deps: { inline: [/nuxt-security/] } },
          include: [
            "server/**/*.test.ts",
            "server/**/__tests__/**/*.ts",
            "app/**/*.test.ts",
            "app/**/__tests__/**/*.ts",
            "shared/**/*.test.ts",
            "shared/**/__tests__/**/*.ts",
            "i18n/**/*.test.ts",
            "i18n/**/__tests__/**/*.ts",
            // Die übrigen Skript-Tests laufen mit `node --test`.
            "scripts/restore-drill/**/*.test.mjs",
          ],
          exclude: ["**/node_modules/**", "**/*.itest.ts"],
        },
      },
      {
        resolve: { alias },
        oxc: nestedCheckoutOxcOptions,
        test: {
          name: "integration",
          environment: "node",
          globals: true,
          include: ["server/**/*.itest.ts"],
          globalSetup: ["./server/test/global-setup.ts"],
          setupFiles: ["./server/test/setup-integration.ts"],
          fileParallelism: false,
          // Integration snapshots must not depend on the developer's host
          // timezone. Pinning TZ here (rather than mutating process.env in
          // an individual test file) applies deterministically to every
          // file in this project regardless of run order.
          env: { TZ: "UTC" },
          poolOptions: {
            threads: { singleThread: true },
            forks: { singleFork: true },
          },
        },
      },
    ],
  },
  resolve: { alias },
});
