import { describe, expect, it } from "vitest";

import {
  apiKeyExpiry,
  apiKeyHintLabel,
  apiKeyValidityChoices,
  defaultApiKeyScopes,
} from "./mcp-api-keys";

const NOW = new Date("2026-07-01T12:00:00.000Z");
const inDays = (days: number) =>
  new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
const expiry = (days: number, expired = false) =>
  apiKeyExpiry({ expiresAt: inDays(days), expired }, NOW);

describe("API key list values", () => {
  it("warns from 14 days left and calls a passed date expired", () => {
    expect(expiry(15)).toEqual({ state: "ok" });
    expect(expiry(14)).toEqual({ state: "soon", days: 14 });
    expect(expiry(5.5)).toEqual({ state: "soon", days: 6 });
    expect(expiry(0.01)).toEqual({ state: "soon", days: 1 });
    expect(expiry(0)).toEqual({ state: "expired" });
    expect(expiry(3, true)).toEqual({ state: "expired" });
  });

  it("shows the hint behind the prefix", () => {
    expect(apiKeyHintLabel("7Kd2")).toBe("rh_7Kd2…");
  });

  it("preselects the read scopes and never a paid one", () => {
    expect(
      defaultApiKeyScopes([
        { scope: "rankheld:project:read", paid: false },
        { scope: "rankheld:analysis:read", paid: true },
        { scope: "rankheld:context:write", paid: false },
        { scope: "rankheld:keyword:write", paid: true },
      ]),
    ).toEqual(["rankheld:project:read"]);
  });

  it("offers the default validity and nothing above the maximum", () => {
    expect(apiKeyValidityChoices(90, 365)).toEqual([7, 30, 90, 180, 365]);
    expect(apiKeyValidityChoices(45, 60)).toEqual([7, 30, 45, 60]);
  });
});
