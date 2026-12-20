import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { gscConnectBodySchema } from "#server/utils/gsc-connect-input";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

const VALID = {
  gscConnectionId: 7,
  propertyUrl: "sc-domain:example.com",
  propertyType: "domain",
  backfillMonths: 6,
};

describe("gscConnectBodySchema", () => {
  it("accepts the body the UI actually sends", () => {
    expect(
      gscConnectBodySchema.safeParse({ ...VALID, reconnect: true }).success,
    ).toBe(true);
  });

  it("accepts backfillMonths 0 — the pinned 'keep the existing value' signal", () => {
    // gsc-connect.post.characterization.itest.ts's reconnect case sends 0 and
    // expects the property to keep its previous backfillMonths, because the
    // service reads it as `input.backfillMonths || existing.backfillMonths`.
    // Rejecting 0 here would break that contract.
    expect(
      gscConnectBodySchema.safeParse({ ...VALID, backfillMonths: 0 }).success,
    ).toBe(true);
  });

  it("rejects a missing propertyUrl instead of letting it reach NOT NULL", () => {
    const { propertyUrl: _omitted, ...withoutUrl } = VALID;
    const result = gscConnectBodySchema.safeParse(withoutUrl);
    expect(result.success).toBe(false);
    expect(result.error?.flatten().fieldErrors.propertyUrl).toBeTruthy();
  });

  it("rejects an empty propertyUrl", () => {
    expect(
      gscConnectBodySchema.safeParse({ ...VALID, propertyUrl: "   " }).success,
    ).toBe(false);
  });

  it("rejects a propertyType outside what gscPropertyType can produce", () => {
    expect(
      gscConnectBodySchema.safeParse({ ...VALID, propertyType: "sitemap" })
        .success,
    ).toBe(false);
    expect(
      gscConnectBodySchema.safeParse({ ...VALID, propertyType: "url-prefix" })
        .success,
    ).toBe(true);
  });

  it("rejects a wrong-typed or out-of-range backfillMonths", () => {
    for (const backfillMonths of ["6", 6.5, -1, 17, null]) {
      expect(
        gscConnectBodySchema.safeParse({ ...VALID, backfillMonths }).success,
      ).toBe(false);
    }
  });

  it("rejects a non-integer gscConnectionId", () => {
    for (const gscConnectionId of ["7", 0, -3, 1.5]) {
      expect(
        gscConnectBodySchema.safeParse({ ...VALID, gscConnectionId }).success,
      ).toBe(false);
    }
  });

  it("rejects unknown keys rather than silently ignoring them", () => {
    expect(
      gscConnectBodySchema.safeParse({ ...VALID, projectId: 1 }).success,
    ).toBe(false);
  });
});

describe("POST /api/projects/[cuid]/gsc-connect check ordering", () => {
  // The endpoint's ownership check must run before body validation, or a
  // malformed body against someone else's project cuid would answer 400 and
  // confirm the cuid exists. Pinned positionally because that is the only
  // thing the ordering *is*; a bare `toContain` for both names would pass
  // with them in either order, which is exactly the tautological shape this
  // codebase keeps re-learning to avoid.
  it("resolves ownership before it validates the body", () => {
    const src = read("../../api/projects/[cuid]/gsc-connect.post.ts");
    const ownership = src.indexOf("await requireProjectAccess(");
    const validation = src.indexOf("await readValidatedBody(");
    expect(ownership).toBeGreaterThan(-1);
    expect(validation).toBeGreaterThan(-1);
    expect(ownership).toBeLessThan(validation);
  });

  it("hands the parsed body to the service, not the raw one", () => {
    const src = read("../../api/projects/[cuid]/gsc-connect.post.ts");
    expect(src).toContain(
      "connectGscProperty(session.user!.id, cuid, body.data)",
    );
    expect(src).not.toContain("readBody(");
  });
});
