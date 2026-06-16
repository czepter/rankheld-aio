import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const filesThatRunUnderNuxtDev = [
  "server/utils/gsc-oauth.ts",
  "server/api/gsc/connections/[id]/sites.get.ts",
  "server/workers/lib/gsc-client.ts",
];

describe("Google API dependency surface", () => {
  it("does not import the root googleapis package from Nuxt dev code", () => {
    for (const file of filesThatRunUnderNuxtDev) {
      const source = readFileSync(join(process.cwd(), file), "utf8");

      expect(source, file).not.toMatch(/from\s+["']googleapis["']/);
      expect(source, file).not.toMatch(/import\(["']googleapis["']\)/);
    }
  });
});
