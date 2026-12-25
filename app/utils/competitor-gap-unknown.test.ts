import { describe, expect, it } from "vitest";

import { gapBar } from "./competitor-gap";

describe("gapBar with an unknown position", () => {
  it("draws no verdict against a position nobody saw", () => {
    expect(
      gapBar(
        {
          own: { position: null },
          rival: { position: 3 },
          ownUnknown: true,
        },
        10,
      ),
    ).toEqual({ state: "unknown", side: null, width: 0, places: null });
  });
});
