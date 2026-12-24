import { beforeAll, describe, expect, it } from "vitest";

import { createBingOAuthState, verifyBingOAuthState } from "../bing-oauth";
import { createGaOAuthState } from "../ga-oauth";
import {
  createSignedOAuthState,
  readOAuthStateLocale,
  verifySignedOAuthState,
} from "../google-oauth";
import { createOAuthState, verifyOAuthState } from "../gsc-oauth";

beforeAll(() => {
  process.env.OAUTH_STATE_SECRET ??= "test-oauth-state-secret";
});

describe("the language in the signed OAuth state", () => {
  it("is kept for every connection", () => {
    expect(
      readOAuthStateLocale(createOAuthState("p", { locale: "en" }), "gsc"),
    ).toBe("en");
    expect(
      readOAuthStateLocale(
        createGaOAuthState("p", { locale: "en" }),
        "analytics",
      ),
    ).toBe("en");
    expect(
      readOAuthStateLocale(createBingOAuthState("p", { locale: "de" }), "bing"),
    ).toBe("de");
  });

  it("is absent in a state without one, and the state still verifies", () => {
    const state = createOAuthState("p", { onboarding: true });
    expect(verifySignedOAuthState(state).locale).toBeUndefined();
    expect(verifyOAuthState(state)).toEqual({
      projectCuid: "p",
      onboarding: true,
      returnTo: undefined,
    });
    expect(verifyBingOAuthState(createBingOAuthState("p")).projectCuid).toBe(
      "p",
    );
  });

  it("drops a value the app does not offer", () => {
    const state = createSignedOAuthState("p", {
      locale: "/evil" as unknown as "en",
    });
    expect(verifySignedOAuthState(state).locale).toBeUndefined();
  });

  it("is not read from a state of another connection or a forged one", () => {
    const bing = createBingOAuthState("p", { locale: "en" });
    expect(readOAuthStateLocale(bing, "gsc")).toBeUndefined();
    expect(
      readOAuthStateLocale(`${bing.split(".")[0]}.forged`, "bing"),
    ).toBeUndefined();
    expect(readOAuthStateLocale(undefined, "bing")).toBeUndefined();
    expect(readOAuthStateLocale(["x"], "bing")).toBeUndefined();
  });
});
