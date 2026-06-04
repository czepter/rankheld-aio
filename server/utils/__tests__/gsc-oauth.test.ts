import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createOAuthState, verifyOAuthState } from "#server/utils/gsc-oauth";

const originalSecret = process.env.OAUTH_STATE_SECRET;

describe("GSC OAuth state", () => {
  beforeEach(() => {
    process.env.OAUTH_STATE_SECRET = "test-secret";
  });

  afterEach(() => {
    process.env.OAUTH_STATE_SECRET = originalSecret;
  });

  it("round-trips the onboarding flag", () => {
    const state = createOAuthState("project-123", { onboarding: true });

    expect(verifyOAuthState(state)).toEqual({
      projectCuid: "project-123",
      onboarding: true,
      returnTo: undefined,
    });
  });

  it("round-trips the settings sync return target", () => {
    const state = createOAuthState("project-123", {
      returnTo: "settings-syncs",
    });

    expect(verifyOAuthState(state)).toEqual({
      projectCuid: "project-123",
      onboarding: false,
      returnTo: "settings-syncs",
    });
  });
});
