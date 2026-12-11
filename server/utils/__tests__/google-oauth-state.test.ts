import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GA_OAUTH_SCOPES } from "#server/services/analytics/ga-fields";
import { createGaOAuthState, verifyGaOAuthState } from "#server/utils/ga-oauth";
import { createOAuthState, verifyOAuthState } from "#server/utils/gsc-oauth";
import { decryptToken, encryptToken } from "#server/utils/google-oauth";

const originalSecret = process.env.OAUTH_STATE_SECRET;
const originalKey = process.env.GSC_TOKEN_ENC_KEY;

describe("OAuth state purposes", () => {
  beforeEach(() => {
    process.env.OAUTH_STATE_SECRET = "test-secret";
  });
  afterEach(() => {
    process.env.OAUTH_STATE_SECRET = originalSecret;
  });

  it("round-trips an analytics state", () => {
    const state = createGaOAuthState("proj-1", {
      returnTo: "settings-integrations",
    });
    expect(verifyGaOAuthState(state)).toEqual({
      projectCuid: "proj-1",
      returnTo: "settings-integrations",
    });
  });

  it("refuses a Search Console state in the analytics callback", () => {
    expect(() => verifyGaOAuthState(createOAuthState("proj-1"))).toThrow();
  });

  it("refuses an analytics state in the Search Console callback", () => {
    expect(() => verifyOAuthState(createGaOAuthState("proj-1"))).toThrow();
  });

  it("refuses a tampered state", () => {
    const state = createGaOAuthState("proj-1");
    expect(() => verifyGaOAuthState(`${state}0`)).toThrow();
  });
});

describe("token encryption", () => {
  beforeEach(() => {
    process.env.GSC_TOKEN_ENC_KEY = "00".repeat(32);
  });
  afterEach(() => {
    process.env.GSC_TOKEN_ENC_KEY = originalKey;
  });

  it("keeps the iv:tag:cipher format", async () => {
    const encrypted = await encryptToken("secret-token");
    expect(encrypted.split(":")).toHaveLength(3);
    expect(await decryptToken(encrypted)).toBe("secret-token");
  });
});

describe("scope lists", () => {
  it("asks for read-only analytics and the account email only", () => {
    expect([...GA_OAUTH_SCOPES]).toEqual([
      "https://www.googleapis.com/auth/analytics.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ]);
  });
});
