import { describe, expect, it } from "vitest";

import { gscSiteHealthJobId } from "../site-health-job";

describe("gscSiteHealthJobId", () => {
  it("is the same for one property all UTC day, with no colon", () => {
    const morning = new Date("2026-12-01T03:30:00Z");
    const evening = new Date("2026-12-01T23:59:59Z");
    expect(gscSiteHealthJobId(7, morning)).toBe("gsc-site-health-7-2026-12-01");
    expect(gscSiteHealthJobId(7, evening)).toBe(gscSiteHealthJobId(7, morning));
    expect(gscSiteHealthJobId(7, morning)).not.toContain(":");
  });

  it("differs by property and by day", () => {
    const day = new Date("2026-12-01T03:30:00Z");
    expect(gscSiteHealthJobId(8, day)).not.toBe(gscSiteHealthJobId(7, day));
    expect(gscSiteHealthJobId(7, new Date("2026-12-02T00:00:00Z"))).toBe(
      "gsc-site-health-7-2026-12-02",
    );
  });
});
