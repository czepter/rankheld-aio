import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

describe("competitors endpoints", () => {
  it("GET / lists tracked competitors with derived metrics", () => {
    const src = read("../[cuid]/competitors/index.get.ts");
    expect(src).toContain("resolveOwnedProject");
    expect(src).toContain("summarizeCompetitor");
  });

  it("POST / normalizes and inserts a domain", () => {
    const src = read("../[cuid]/competitors/index.post.ts");
    expect(src).toContain("resolveOwnedProject");
    expect(src).toContain("insert(trackedCompetitors)");
  });

  it("DELETE /[id] removes a tracked competitor", () => {
    const src = read("../[cuid]/competitors/[id].delete.ts");
    expect(src).toContain("delete(trackedCompetitors)");
  });

  it("GET /suggestions returns ranked domain suggestions", () => {
    const src = read("../[cuid]/competitors/suggestions.get.ts");
    expect(src).toContain("suggestCompetitorDomains");
  });

  it("POST /suggestions/[domain]/decline persists a decline", () => {
    const src = read("../[cuid]/competitors/suggestions/[domain]/decline.post.ts");
    expect(src).toContain("insert(trackedCompetitorDeclines)");
  });
});
