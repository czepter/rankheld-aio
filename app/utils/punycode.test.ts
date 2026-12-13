import { describe, expect, it } from "vitest";

import { decodeDomain } from "./punycode";

describe("decodeDomain", () => {
  it("decodes punycode labels of a host and of a URL", () => {
    expect(decodeDomain("xn--mller-kva.de")).toBe("müller.de");
    expect(decodeDomain("www.xn--fotostudio-kln-6pb.de")).toBe(
      "www.fotostudio-köln.de",
    );
    expect(decodeDomain("xn--hochzeit-thringen-d3b.de")).toBe(
      "hochzeit-thüringen.de",
    );
    expect(decodeDomain("https://xn--mller-kva.de/preise")).toBe(
      "https://müller.de/preise",
    );
  });

  it("leaves a plain host and a broken label as they are", () => {
    expect(decodeDomain("beispiel-studio.de")).toBe("beispiel-studio.de");
    expect(decodeDomain("xn--!.de")).toBe("xn--!.de");
  });
});
