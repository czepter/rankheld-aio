/* The Search Console consent never carries analytics access (RANKH-111). */
import { describe, expect, it, vi } from "vitest";

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: vi.fn(async () => ({ id: 5, cuid: "p1" })),
}));
vi.mock("#server/services/gsc/sync-overview", () => ({
  assertProjectHasNoGscAccount: vi.fn(),
}));

describe("the Search Console consent", () => {
  it("asks for exactly the Search Console and e-mail scopes", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "client-id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "client-secret");
    vi.stubEnv("GSC_TOKEN_ENC_KEY", "test-key");
    vi.stubEnv("OAUTH_STATE_SECRET", "state-secret");
    const { startGscOauth } = await import("#server/services/gsc/oauth-start");

    const url = new URL(await startGscOauth("u1", "p1", { onboarding: false }));

    expect(url.searchParams.get("scope")!.split(" ")).toEqual([
      "https://www.googleapis.com/auth/webmasters.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ]);
    expect(url.search).not.toContain("analytics");
    expect([null, "false"]).toContain(
      url.searchParams.get("include_granted_scopes"),
    );
  });

  it("shows Google's account chooser only when asked to", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "client-id");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "client-secret");
    vi.stubEnv("GSC_TOKEN_ENC_KEY", "test-key");
    vi.stubEnv("OAUTH_STATE_SECRET", "state-secret");
    const { startGscOauth } = await import("#server/services/gsc/oauth-start");

    const plain = new URL(
      await startGscOauth("u1", "p1", { onboarding: true }),
    );
    const chooser = new URL(
      await startGscOauth("u1", "p1", {
        onboarding: true,
        selectAccount: true,
      }),
    );

    expect(plain.searchParams.get("prompt")).toBe("consent");
    expect(chooser.searchParams.get("prompt")).toBe("select_account consent");
  });
});
