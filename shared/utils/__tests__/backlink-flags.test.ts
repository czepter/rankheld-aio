import { describe, expect, it } from "vitest";

import { backlinkFlagsOf } from "../backlink-flags";

const base = {
  isNew: null,
  isLost: null,
  isBroken: null,
  nofollow: null,
  linksCount: null,
};

describe("backlinkFlagsOf", () => {
  it("shows no flag for a state the provider did not state", () => {
    expect(backlinkFlagsOf(base)).toEqual([]);
  });

  it("lists new, lost, broken, nofollow and multiple with the count", () => {
    expect(
      backlinkFlagsOf({
        isNew: true,
        isLost: true,
        isBroken: true,
        nofollow: true,
        linksCount: 3,
      }),
    ).toEqual([
      { key: "new" },
      { key: "lost" },
      { key: "broken" },
      { key: "nofollow" },
      { key: "multiple", count: 3 },
    ]);
  });

  it("does not flag false values or a single link", () => {
    expect(
      backlinkFlagsOf({
        isNew: false,
        isLost: false,
        isBroken: false,
        nofollow: false,
        linksCount: 1,
      }),
    ).toEqual([]);
  });
});
