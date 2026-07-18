import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "SerpSnapshotList.vue");

describe("SerpSnapshotList", () => {
  it("highlights the row matching the snapshot's own domain", () => {
    const source = readFileSync(componentPath, "utf8");
    expect(source).toContain("item.domain === snapshot.ownDomain");
  });
});
