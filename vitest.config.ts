import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const resolvePath = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["server/**/*.test.ts", "server/**/__tests__/**/*.ts"],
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
