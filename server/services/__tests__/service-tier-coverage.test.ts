import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// ADR-017: every top-level domain directory and `.ts` module under
// `server/services/` must be classified into exactly one tier (`foundation`,
// `sources`, or `composites`) in `eslint.config.mjs`. Because ESLint flat
// config scopes each tier with an explicit non-overlapping `files` list, an
// unclassified domain would receive neither the tier ban nor the database ban
// — this test fails the build the moment a new folder or top-level file is
// added without assigning its tier.

const repoRoot = process.cwd();
const servicesRoot = join(repoRoot, "server/services");
const eslintConfigText = readFileSync(
  join(repoRoot, "eslint.config.mjs"),
  "utf8",
);

function parseServiceTiers(source: string): {
  foundation: string[];
  sources: string[];
  composites: string[];
} {
  const blockMatch = source.match(
    /const\s+SERVICE_TIERS\s*=\s*\{([\s\S]*?)\n\};/,
  );
  if (!blockMatch) {
    throw new Error(
      "Could not locate `const SERVICE_TIERS = { ... };` in eslint.config.mjs",
    );
  }
  const block = blockMatch[1]!;

  const parseArray = (tier: string): string[] => {
    const match = block.match(new RegExp(`${tier}\\s*:\\s*\\[([\\s\\S]*?)\\]`));
    if (!match) {
      throw new Error(`Could not locate tier \`${tier}\` inside SERVICE_TIERS`);
    }
    return [...match[1]!.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]!);
  };

  return {
    foundation: parseArray("foundation"),
    sources: parseArray("sources"),
    composites: parseArray("composites"),
  };
}

function listServiceEntries(): string[] {
  return readdirSync(servicesRoot, { withFileTypes: true })
    .filter((entry) => {
      if (entry.isDirectory()) return entry.name !== "__tests__";
      return (
        entry.name.endsWith(".ts") && !/\.(test|itest)\.ts$/.test(entry.name)
      );
    })
    .map((entry) => entry.name)
    .sort();
}

describe("vertical service domain tiers (ADR-017)", () => {
  const tiers = parseServiceTiers(eslintConfigText);
  const allClassified = [
    ...tiers.foundation,
    ...tiers.sources,
    ...tiers.composites,
  ];
  const entriesOnDisk = listServiceEntries();

  it("classifies every directory and top-level .ts module under server/services/", () => {
    const classifiedSet = new Set(allClassified);
    const unclassified = entriesOnDisk.filter(
      (entry) => !classifiedSet.has(entry),
    );
    expect(unclassified).toEqual([]);
  });

  it("does not assign any service domain to more than one tier", () => {
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const entry of allClassified) {
      if (seen.has(entry)) duplicates.push(entry);
      seen.add(entry);
    }
    expect(duplicates).toEqual([]);
  });

  it("does not keep stale entries that no longer exist under server/services/", () => {
    const diskSet = new Set(entriesOnDisk);
    const stale = allClassified.filter((entry) => !diskSet.has(entry));
    expect(stale).toEqual([]);
  });

  it("wires all three non-overlapping tier blocks in eslint.config.mjs", () => {
    expect(eslintConfigText).toContain("tierFiles(SERVICE_TIERS.foundation)");
    expect(eslintConfigText).toContain("tierFiles(SERVICE_TIERS.sources)");
    expect(eslintConfigText).toContain("tierFiles(SERVICE_TIERS.composites)");
    expect(eslintConfigText).toContain("...SERVICE_TIERS.sources");
    expect(eslintConfigText).toContain("...SERVICE_TIERS.composites");
    expect(eslintConfigText).toContain("SERVICE_DB_RESTRICTIONS");
  });
});
