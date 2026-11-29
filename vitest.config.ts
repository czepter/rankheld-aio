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
    projects: [
      {
        resolve: { alias },
        oxc: nestedCheckoutOxcOptions,
        test: {
          name: "unit",
          environment: "node",
          globals: true,
          include: [
            "server/**/*.test.ts",
            "server/**/__tests__/**/*.ts",
            "app/**/*.test.ts",
            "app/**/__tests__/**/*.ts",
            "shared/**/*.test.ts",
            "shared/**/__tests__/**/*.ts",
            "i18n/**/*.test.ts",
            "i18n/**/__tests__/**/*.ts",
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
