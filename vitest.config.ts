import { fileURLToPath } from "node:url";
import "dotenv/config";
import { defineConfig } from "vitest/config";

const resolvePath = (path: string) =>
  fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  test: {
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
  },
  resolve: {
    alias: {
      "#server": resolvePath("./server"),
      "#shared": resolvePath("./shared"),
      "~~": resolvePath("./"),
      "@@": resolvePath("./"),
      "~": resolvePath("./app"),
      "@": resolvePath("./app"),
    },
  },
});
