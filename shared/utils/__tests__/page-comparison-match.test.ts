import { describe, expect, it } from "vitest";

import { matchLevel, urlMatchLevel } from "../page-comparison-match";

describe("matchLevel", () => {
  it("tells the four levels apart", () => {
    const kw = "hochzeitsfotograf jena";
    expect(matchLevel("Der beste Hochzeitsfotograf Jena Preise", kw)).toBe(
      "exact",
    );
    expect(
      matchLevel("Jena: Fotograf für die Hochzeitsfotograf-Suche", kw),
    ).toBe("all_words");
    expect(matchLevel("Hochzeitsfotograf aus Weimar", kw)).toBe("partial");
    expect(matchLevel("Taufe in Weimar", kw)).toBe("none");
  });

  it("is null for missing text and none for an empty keyword", () => {
    expect(matchLevel(null, "jena")).toBeNull();
    expect(matchLevel(undefined, "jena")).toBeNull();
    expect(matchLevel("Jena", "")).toBe("none");
    expect(matchLevel("", "jena")).toBe("none");
  });

  it("lets a compound with an ending name the keyword", () => {
    expect(
      matchLevel("Hochzeitsfotografie Jena", "hochzeitsfotograf jena"),
    ).toBe("exact");
    expect(matchLevel("Hochzeitsfotograf jena", "Hochzeitsfotografie")).toBe(
      "none",
    );
  });
});

describe("urlMatchLevel", () => {
  it("reads hyphens, underscores and slashes as spaces", () => {
    expect(
      urlMatchLevel(
        "https://www.x.example/hochzeitsfotograf-jena/preise",
        "hochzeitsfotograf jena",
      ),
    ).toBe("exact");
    expect(
      urlMatchLevel(
        "https://x.example/jena_hochzeitsfotograf",
        "hochzeitsfotograf jena",
      ),
    ).toBe("all_words");
    expect(
      urlMatchLevel(
        "https://x.example/hochzeits-fotograf-jena",
        "hochzeits fotograf jena",
      ),
    ).toBe("exact");
  });

  it("decodes encoded umlauts and reads the host", () => {
    expect(urlMatchLevel("https://x.example/f%C3%BCr-paare", "für paare")).toBe(
      "exact",
    );
    expect(urlMatchLevel("https://jena-fotos.example/", "fotos jena")).toBe(
      "all_words",
    );
  });

  it("survives an unparseable url", () => {
    expect(urlMatchLevel("not a url jena", "jena")).toBe("exact");
  });
});
