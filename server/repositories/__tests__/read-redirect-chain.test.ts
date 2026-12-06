import { describe, expect, it, vi } from "vitest";

import { readRedirectChain } from "../page.repo";

vi.mock("#server/db", () => ({ db: {} }));

describe("readRedirectChain", () => {
  it("keeps the intermediate URLs of a full chain", () => {
    expect(
      readRedirectChain([
        { url: "https://a.test/1", status: 301 },
        { url: "https://a.test/2", status: 302 },
        { url: "https://a.test/3", status: 200 },
      ]),
    ).toEqual(["https://a.test/2"]);
  });

  it("keeps the string rows written before the full chain", () => {
    expect(readRedirectChain(["https://a.test/2"])).toEqual([
      "https://a.test/2",
    ]);
  });

  it("is empty for a single redirect and for no value", () => {
    expect(
      readRedirectChain([
        { url: "https://a.test/1", status: 301 },
        { url: "https://a.test/2", status: 200 },
      ]),
    ).toEqual([]);
    expect(readRedirectChain(null)).toEqual([]);
  });
});
