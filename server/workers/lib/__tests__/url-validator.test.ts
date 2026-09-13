import { afterEach, describe, expect, it, vi } from "vitest";

// `node:dns/promises` is mocked so `validateUrl` never performs a real DNS
// lookup, and `../pinned-fetch` so no request leaves the process. The pinned
// connection itself is proven against a real local server in
// pinned-fetch.test.ts.
const lookupMock = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: lookupMock }));
const fetchPinnedMock = vi.hoisted(() => vi.fn());
vi.mock("../pinned-fetch", () => ({ fetchPinned: fetchPinnedMock }));

const {
  isPrivateIP,
  validateUrl,
  validateAndFetchUrl,
  fetchWithRedirectValidation,
  UrlValidationError,
} = await import("../url-validator");

function fakeResponse(opts: { status?: number; location?: string }) {
  return new Response(opts.status === 302 ? "moved" : "ok", {
    status: opts.status ?? 200,
    headers: opts.location ? { location: opts.location } : {},
  });
}

afterEach(() => {
  // vitest 4 narrowed vi.restoreAllMocks() to vi.spyOn spies, so plain vi.fn()
  // mocks keep call history and queued values unless reset explicitly.
  lookupMock.mockReset();
  fetchPinnedMock.mockReset();
});

describe("isPrivateIP", () => {
  it("flags cloud instance metadata (link-local) as private", () => {
    expect(isPrivateIP("169.254.169.254")).toBe(true);
  });

  it("flags loopback (e.g. a locally-run Redis) as private", () => {
    expect(isPrivateIP("127.0.0.1")).toBe(true);
  });

  it("flags RFC1918 ranges as private", () => {
    expect(isPrivateIP("10.0.0.5")).toBe(true);
    expect(isPrivateIP("172.16.0.5")).toBe(true);
    expect(isPrivateIP("192.168.1.5")).toBe(true);
  });

  it("does not flag a public IP as private", () => {
    expect(isPrivateIP("203.0.113.10")).toBe(false);
  });
});

describe("validateUrl — SSRF rejection", () => {
  it("rejects a hostname resolving to cloud instance metadata", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "169.254.169.254" }]);

    await expect(
      validateUrl("http://metadata.internal/latest/meta-data/"),
    ).rejects.toMatchObject({
      name: "UrlValidationError",
      code: "PRIVATE_IP_DETECTED",
    });
  });

  it("rejects a hostname resolving to the app's own Redis (loopback)", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "127.0.0.1" }]);

    await expect(validateUrl("http://localhost:6379/")).rejects.toBeInstanceOf(
      UrlValidationError,
    );
  });

  it("rejects a non-http(s) scheme before any DNS lookup", async () => {
    await expect(validateUrl("file:///etc/passwd")).rejects.toMatchObject({
      code: "INVALID_SCHEME",
    });
    expect(lookupMock).not.toHaveBeenCalled();
  });

  it("accepts a hostname resolving only to public IPs", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.10" }]);

    await expect(validateUrl("https://example.com/")).resolves.toMatchObject({
      valid: true,
      pinnedIp: "203.0.113.10",
    });
  });
});

describe("validateAndFetchUrl — TOCTOU / DNS-rebinding protection", () => {
  it("connects to the validated IP instead of re-resolving the hostname", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.10" }]);
    fetchPinnedMock.mockResolvedValueOnce(fakeResponse({}));
    const init = { headers: { "User-Agent": "RankHeld/1.0" } };

    const response = await validateAndFetchUrl("https://example.com/", init);

    expect(response.status).toBe(200);
    expect(fetchPinnedMock).toHaveBeenCalledWith(
      "https://example.com/",
      "203.0.113.10",
      init,
    );
  });

  it("never issues a request for a URL that fails validation", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "169.254.169.254" }]);

    await expect(
      validateAndFetchUrl("https://example.com/"),
    ).rejects.toMatchObject({ code: "PRIVATE_IP_DETECTED" });
    expect(fetchPinnedMock).not.toHaveBeenCalled();
  });
});

describe("fetchWithRedirectValidation — per-hop redirect re-validation", () => {
  it("does not follow a redirect from a validated public URL to a private/metadata IP", async () => {
    // Hop 1: example.com resolves publicly and 302s to the metadata endpoint.
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.10" }]);
    fetchPinnedMock.mockResolvedValueOnce(
      fakeResponse({
        status: 302,
        location: "http://169.254.169.254/latest/meta-data/",
      }),
    );
    // Hop 2 (would-be): the metadata hostname resolves to a private IP.
    lookupMock.mockResolvedValueOnce([{ address: "169.254.169.254" }]);

    await expect(
      fetchWithRedirectValidation("https://example.com/"),
    ).rejects.toMatchObject({ code: "PRIVATE_IP_DETECTED" });

    // The redirect target was never actually fetched.
    expect(fetchPinnedMock).toHaveBeenCalledTimes(1);
  });

  it("follows a redirect chain between two validated public hosts, pinning each hop", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.10" }]);
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.20" }]);
    fetchPinnedMock
      .mockResolvedValueOnce(
        fakeResponse({
          status: 302,
          location: "https://cdn.example.com/final.xml",
        }),
      )
      .mockResolvedValueOnce(fakeResponse({ status: 200 }));

    const response = await fetchWithRedirectValidation("https://example.com/");

    expect(response.status).toBe(200);
    expect(fetchPinnedMock.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ["https://example.com/", "203.0.113.10"],
      ["https://cdn.example.com/final.xml", "203.0.113.20"],
    ]);
  });

  it("gives up after too many redirects instead of looping forever", async () => {
    lookupMock.mockResolvedValue([{ address: "203.0.113.10" }]);
    let hop = 0;
    fetchPinnedMock.mockImplementation(async () => {
      hop += 1;
      return fakeResponse({
        status: 302,
        location: `https://example.com/hop-${hop}`,
      });
    });

    await expect(
      fetchWithRedirectValidation("https://example.com/", {}, 3),
    ).rejects.toMatchObject({ code: "TOO_MANY_REDIRECTS" });
  });
});
