import { afterEach, describe, expect, it, vi } from "vitest";

const originalSecret = process.env.OAUTH_STATE_SECRET;

describe("GSC OAuth dependency loading", () => {
  afterEach(() => {
    process.env.OAUTH_STATE_SECRET = originalSecret;
    vi.doUnmock("google-auth-library");
    vi.resetModules();
  });

  it("does not load Google auth when only state helpers are used", async () => {
    process.env.OAUTH_STATE_SECRET = "test-secret";
    vi.resetModules();
    const googleAuthImport = vi.fn(() => ({
      OAuth2Client: function OAuth2Client() {},
    }));
    vi.doMock("google-auth-library", googleAuthImport);

    const { createOAuthState, verifyOAuthState } = await import(
      "#server/utils/gsc-oauth"
    );
    const state = createOAuthState("project-123");

    expect(verifyOAuthState(state).projectCuid).toBe("project-123");
    expect(googleAuthImport).not.toHaveBeenCalled();
  });

  it("creates OAuth clients with google-auth-library", async () => {
    vi.resetModules();
    const googleAuthImport = vi.fn(() => ({
      OAuth2Client: function OAuth2Client() {},
    }));
    vi.doMock("google-auth-library", googleAuthImport);

    const { getOAuthClient } = await import("#server/utils/gsc-oauth");

    await getOAuthClient();

    expect(googleAuthImport).toHaveBeenCalledOnce();
  });
});
