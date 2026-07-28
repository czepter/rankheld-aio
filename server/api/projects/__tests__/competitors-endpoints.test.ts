import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

// Slices a named function's body out of `src` so assertions can pin a call
// site rather than a mere declaration elsewhere in the file.
function extractFnBody(src: string, exportSignature: string) {
  const start = src.indexOf(exportSignature);
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n}", start);
  return src.slice(start, end);
}

// Sub-project 4 moved SERP/tracked-competitor queries out of these adapters
// and into server/services/serp/competitors.ts (business logic) and
// server/repositories/tracked-competitor.repo.ts (Drizzle/SQL). The adapters
// now only resolve ownership and delegate; assertions below are repointed at
// the file that now owns each guarantee, and every adapter gets a
// `not.toContain("#server/db")` so a raw-load regression still fails it.

describe("competitors endpoints", () => {
  it("GET / lists tracked competitors with derived metrics", () => {
    const src = read("../[cuid]/competitors/index.get.ts");
    expect(src).toContain("requireOwnedProject");
    expect(src).toContain("listCompetitorsWithSummary");
    expect(src).not.toContain("#server/db");

    // `summarizeCompetitor` (the derived-metrics computation) now lives in
    // the service that `listCompetitorsWithSummary` calls. Assert against
    // the function's own body, not just the file, so the check pins the
    // call site rather than the (separate) declaration below it.
    const serviceSrc = read("../../../services/serp/competitors.ts");
    const summaryFnBody = extractFnBody(
      serviceSrc,
      "export async function listCompetitorsWithSummary",
    );
    expect(summaryFnBody).toContain("summarizeCompetitor(");
  });

  it("GET / fetches SERP snapshot data once per request, not once per competitor", () => {
    const adapterSrc = read("../[cuid]/competitors/index.get.ts");
    expect(adapterSrc).not.toContain("#server/db");

    // The single-fetch-then-map structure now lives in
    // `listCompetitorsWithSummary` (server/services/serp/competitors.ts):
    // `latestSerpItemsByKeyword` must be called exactly once, outside the
    // per-competitor `rows.map`, so N tracked competitors don't trigger N
    // identical unbounded hypertable scans (formerly
    // server/utils/tracked-competitors.ts, now retired).
    const serviceSrc = read("../../../services/serp/competitors.ts");
    const summaryFnBody = extractFnBody(
      serviceSrc,
      "export async function listCompetitorsWithSummary",
    );

    // `latestSerpItemsByKeyword` must be called exactly once within this
    // function, outside the per-competitor `rows.map`, so N tracked
    // competitors don't trigger N identical unbounded hypertable scans. A
    // regression that moves the fetch inside the map (or calls it per-row)
    // would push this count above 1.
    const callCount = (summaryFnBody.match(/latestSerpItemsByKeyword\(/g) ?? []).length;
    expect(callCount).toBe(1);

    const fetchIndex = summaryFnBody.indexOf("latestSerpItemsByKeyword(");
    const mapIndex = summaryFnBody.indexOf("rows.map(");
    expect(fetchIndex).toBeGreaterThan(-1);
    expect(mapIndex).toBeGreaterThan(-1);
    expect(fetchIndex).toBeLessThan(mapIndex);

    // Within that single fetch-then-map, resolveCompetitorRanking takes the
    // pre-built map, not the projectId, and is no longer awaited per-competitor.
    expect(summaryFnBody).toContain("resolveCompetitorRanking(byKeyword, row.domain)");
  });

  it("POST / normalizes and inserts a domain", () => {
    const src = read("../[cuid]/competitors/index.post.ts");
    expect(src).toContain("requireOwnedProject");
    expect(src).toContain("addCompetitor");
    expect(src).not.toContain("#server/db");

    // The insert now happens in the tracked-competitor repository.
    const repoSrc = read("../../../repositories/tracked-competitor.repo.ts");
    expect(repoSrc).toContain("insert(trackedCompetitors)");
  });

  it("DELETE /[id] removes a tracked competitor", () => {
    const src = read("../[cuid]/competitors/[id].delete.ts");
    expect(src).toContain("requireOwnedProject");
    expect(src).toContain("removeCompetitor");
    expect(src).not.toContain("#server/db");

    // The delete now happens in the tracked-competitor repository.
    const repoSrc = read("../../../repositories/tracked-competitor.repo.ts");
    expect(repoSrc).toContain("delete(trackedCompetitors)");
  });

  it("GET /suggestions returns ranked domain suggestions", () => {
    const src = read("../[cuid]/competitors/suggestions.get.ts");
    expect(src).toContain("suggestCompetitorDomains");
    expect(src).not.toContain("#server/db");
  });

  it("POST /suggestions/[domain]/decline persists a decline", () => {
    const src = read("../[cuid]/competitors/suggestions/[domain]/decline.post.ts");
    expect(src).toContain("declineCompetitorDomain");
    expect(src).not.toContain("#server/db");

    // The insert now happens in the tracked-competitor repository.
    const repoSrc = read("../../../repositories/tracked-competitor.repo.ts");
    expect(repoSrc).toContain("insert(trackedCompetitorDeclines)");
  });
});
