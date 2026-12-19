import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createGaOAuthState, verifyGaOAuthState } from "#server/utils/ga-oauth";
import { createOAuthState, verifyOAuthState } from "#server/utils/gsc-oauth";
import {
  createBingOAuthState,
  getBingRedirectUri,
  isBingOAuthConfigured,
  verifyBingOAuthState,
} from "#server/utils/bing-oauth";
import { verifySignedOAuthState } from "#server/utils/google-oauth";

const KEYS = [
  "OAUTH_STATE_SECRET",
  "GSC_TOKEN_ENC_KEY",
  "BING_CLIENT_ID",
  "BING_CLIENT_SECRET",
  "BETTER_AUTH_URL",
] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of KEYS) saved[key] = process.env[key];
  process.env.OAUTH_STATE_SECRET = "test-secret";
});
afterEach(() => {
  for (const key of KEYS) {
    const value = saved[key];
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  }
});

describe("Bing OAuth state", () => {
  it("round-trips a state with the settings return target", () => {
    const state = createBingOAuthState("proj-1", { returnTo: "settings-bing" });
    expect(verifyBingOAuthState(state)).toEqual({
      projectCuid: "proj-1",
      returnTo: "settings-bing",
    });
  });

  it("round-trips a state without a return target", () => {
    expect(verifyBingOAuthState(createBingOAuthState("proj-1"))).toEqual({
      projectCuid: "proj-1",
      returnTo: undefined,
    });
  });

  it("carries the bing purpose", () => {
    expect(
      verifySignedOAuthState(createBingOAuthState("proj-1")).purpose,
    ).toBe("bing");
  });

  it("refuses Search Console and Analytics states in the Bing callback", () => {
    expect(() => verifyBingOAuthState(createOAuthState("proj-1"))).toThrow();
    expect(() => verifyBingOAuthState(createGaOAuthState("proj-1"))).toThrow();
  });

  it("refuses a Bing state in the Search Console and Analytics callbacks", () => {
    const state = createBingOAuthState("proj-1", { returnTo: "settings-bing" });
    expect(() => verifyOAuthState(state)).toThrow();
    expect(() => verifyGaOAuthState(state)).toThrow();
  });

  it("refuses a tampered state", () => {
    const state = createBingOAuthState("proj-1");
    expect(() => verifyBingOAuthState(`${state}0`)).toThrow();
  });

  it("refuses an unknown return target", () => {
    const state = createBingOAuthState("proj-1");
    expect(verifyBingOAuthState(state).returnTo).toBeUndefined();
  });
});

describe("getBingRedirectUri", () => {
  it("uses BETTER_AUTH_URL", () => {
    process.env.BETTER_AUTH_URL = "https://app.example.test";
    expect(getBingRedirectUri()).toBe(
      "https://app.example.test/api/bing/oauth-callback",
    );
  });

  it("falls back to localhost", () => {
    Reflect.deleteProperty(process.env, "BETTER_AUTH_URL");
    expect(getBingRedirectUri()).toBe(
      "http://localhost:9999/api/bing/oauth-callback",
    );
  });
});

describe("isBingOAuthConfigured", () => {
  it("needs all four values", () => {
    process.env.BING_CLIENT_ID = "id";
    process.env.BING_CLIENT_SECRET = "secret";
    process.env.GSC_TOKEN_ENC_KEY = "00".repeat(32);
    expect(isBingOAuthConfigured()).toBe(true);
    for (const key of KEYS.filter((k) => k !== "BETTER_AUTH_URL")) {
      const value = process.env[key];
      Reflect.deleteProperty(process.env, key);
      expect(isBingOAuthConfigured()).toBe(false);
      process.env[key] = value;
    }
  });
});
