import { describe, expect, it } from "vitest";

import { brandLabel, brandLabels } from "../brand-terms";

describe("brandLabel", () => {
  it("takes the label in front of the public suffix, not the first label", () => {
    expect(brandLabel("shop.rivale.de")).toBe("rivale");
    expect(brandLabel("rivale.co.uk")).toBe("rivale");
    expect(brandLabel("www.rivale.com")).toBe("rivale");
  });

  it("decodes punycode", () => {
    expect(brandLabel("xn--bcher-kva.de")).toBe("bücher");
    expect(brandLabel("shop.xn--bcher-kva.de")).toBe("bücher");
  });

  it("leaves out names shorter than three characters and hosts without a name", () => {
    expect(brandLabel("a.de")).toBeNull();
    expect(brandLabel("ab.com")).toBeNull();
    expect(brandLabel("co.uk")).toBeNull();
    expect(brandLabel("")).toBeNull();
  });
});

describe("brandLabels", () => {
  it("is distinct, in order and capped", () => {
    expect(
      brandLabels(["rivale.de", "shop.rivale.de", "a.de", "other.com"], 20),
    ).toEqual(["rivale", "other"]);
    expect(brandLabels(["aaa.de", "bbb.de", "ccc.de"], 2)).toEqual([
      "aaa",
      "bbb",
    ]);
  });
});
