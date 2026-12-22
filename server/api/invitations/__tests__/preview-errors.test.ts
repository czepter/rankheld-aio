/* The preview route's URL holds the invitation token, so nothing it throws may
   reach Nitro as unhandled: that would print the URL. */
import { describe, expect, it, vi } from "vitest";

const preview = vi.fn();
vi.mock("#server/services/teams/invitations", () => ({
  previewInvitation: preview,
}));

describe("GET /api/invitations/[token]", () => {
  it("answers an unexpected failure with a handled 500", async () => {
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal("getRouterParam", () => "tok");
    const original = new Error("connection refused");
    preview.mockRejectedValue(original);
    const { default: handler } = await import("../[token].get");

    await expect((handler as (event: object) => unknown)({})).rejects.toSatisfy(
      (error: { statusCode: number; unhandled: boolean; cause: unknown }) =>
        error.statusCode === 500 &&
        !error.unhandled &&
        error.cause === original,
    );
    vi.unstubAllGlobals();
  });
});
