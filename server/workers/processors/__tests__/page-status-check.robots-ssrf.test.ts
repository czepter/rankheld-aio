import { beforeEach, describe, expect, it, vi } from "vitest";

import { readRobotsBlocked } from "../page-status-check";

const fetchWithRedirectValidationMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/url-validator", () => ({
  validateUrl: vi.fn(),
  fetchWithRedirectValidation: fetchWithRedirectValidationMock,
  UrlValidationError: class UrlValidationError extends Error {},
}));

// The module's DB-backed services are irrelevant here; stub them so importing
// it does not open a pool.
vi.mock("#server/services/pages/status-check", () => ({}));
vi.mock("#server/services/events/project-events", () => ({}));

describe("readRobotsBlocked SSRF guard", () => {
  beforeEach(() => {
    fetchWithRedirectValidationMock.mockReset();
  });

  it("returns null when the validator rejects a redirect to an internal address", async () => {
    fetchWithRedirectValidationMock.mockRejectedValue(
      new Error("private IP 169.254.169.254"),
    );
    const globalFetch = vi.spyOn(globalThis, "fetch");

    await expect(
      readRobotsBlocked("https://evil.test/page"),
    ).resolves.toBeNull();
    expect(fetchWithRedirectValidationMock).toHaveBeenCalledWith(
      "https://evil.test/robots.txt",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("still reports a matching Disallow as blocked", async () => {
    fetchWithRedirectValidationMock.mockResolvedValue(
      new Response("User-agent: *\nDisallow: /private\n"),
    );
    await expect(readRobotsBlocked("https://ok.test/private/x")).resolves.toBe(
      true,
    );
  });

  it("returns null for an oversize robots.txt", async () => {
    fetchWithRedirectValidationMock.mockResolvedValue(
      new Response("a".repeat(600 * 1024)),
    );
    await expect(readRobotsBlocked("https://ok.test/")).resolves.toBeNull();
  });
});
