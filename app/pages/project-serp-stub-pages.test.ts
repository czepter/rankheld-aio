import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string) =>
  readFileSync(
    fileURLToPath(new URL(`./project/[project]/${rel}`, import.meta.url)),
    "utf8",
  );

describe("serp tracking stub pages", () => {
  const stubs = [
    {
      file: "serp-tracking/keywords/index.vue",
      title: "Keywords",
      empty: "Noch keine Keywords",
    },
    {
      file: "serp-tracking/keywords/groups/index.vue",
      title: "Keyword-Gruppen",
      empty: "Noch keine Gruppen",
    },
    {
      file: "serp-tracking/competitors/index.vue",
      title: "Competitors",
      empty: "Noch keine Competitors",
    },
  ];

  for (const stub of stubs) {
    it(`${stub.file} is an auth-guarded app-layout page with empty state`, () => {
      const source = read(stub.file);
      expect(source).toContain('middleware: "auth"');
      expect(source).toContain('layout: "app"');
      expect(source).toContain("AppPrototypePageHeader");
      expect(source).toContain(stub.title);
      expect(source).toContain(stub.empty);
      // stubs must not fetch data
      expect(source).not.toContain("useAsyncData");
      expect(source).not.toContain("$fetch");
    });
  }
});
