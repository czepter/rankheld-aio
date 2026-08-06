import { describe, expect, it } from "vitest";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "../aggregator-domain-blocklist";

describe("AGGREGATOR_DOMAIN_BLOCKLIST", () => {
  it("includes well-known aggregators and social platforms", () => {
    for (const domain of [
      "facebook.com",
      "instagram.com",
      "linkedin.com",
      "youtube.com",
      "bark.com",
    ]) {
      expect(AGGREGATOR_DOMAIN_BLOCKLIST).toContain(domain);
    }
  });

  it("contains only lowercase, www-free entries", () => {
    for (const domain of AGGREGATOR_DOMAIN_BLOCKLIST) {
      expect(domain).toBe(domain.toLowerCase());
      expect(domain.startsWith("www.")).toBe(false);
    }
  });
});
