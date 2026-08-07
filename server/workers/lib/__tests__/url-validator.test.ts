import { afterEach, describe, expect, it, vi } from "vitest";

// `node:dns/promises` is mocked so `validateUrl` never performs a real DNS
// lookup — this suite makes no real network request or DNS lookup anywhere.
const lookupMock = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: lookupMock }));

const {
  isPrivateIP,
  validateUrl,
  validateAndFetchUrl,
  fetchWithRedirectValidation,
  UrlValidationError,
} = await import("../url-validator");

function fakeResponse(opts: {
  status?: number;
  remoteAddress?: string | null;
  headers?: Record<string, string>;
}) {
  const headerMap = new Map(
    Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    ok: (opts.status ?? 200) < 400,
    status: opts.status ?? 200,
    socket:
      opts.remoteAddress === null
        ? undefined
        : { remoteAddress: opts.remoteAddress ?? "203.0.113.10" },
    headers: {
      get: (name: string) => headerMap.get(name.toLowerCase()) ?? null,
    },
    text: async () => "ok",
  } as unknown as Response;
}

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
  // lookupMock must be reset explicitly. vitest 4 narrowed
  // vi.restoreAllMocks() to spies created with vi.spyOn, so a plain vi.fn()
  // keeps its call history across tests — which silently broke
  // "rejects a non-http(s) scheme before any DNS lookup", whose whole point is
  // asserting the lookup never happened.
  afterEach(() => {
    vi.restoreAllMocks();
    lookupMock.mockReset();
  });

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
  afterEach(() => {
    vi.restoreAllMocks();
    lookupMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("rejects when the actual response socket IP differs from the validated (pinned) IP", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.10" }]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => fakeResponse({ remoteAddress: "169.254.169.254" })),
    );

    await expect(
      validateAndFetchUrl("https://example.com/"),
    ).rejects.toMatchObject({ code: "DNS_REBINDING_DETECTED" });
  });

  it("succeeds when the response socket IP matches the pinned IP", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.10" }]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => fakeResponse({ remoteAddress: "203.0.113.10" })),
    );

    await expect(
      validateAndFetchUrl("https://example.com/"),
    ).resolves.toBeDefined();
  });
});

describe("fetchWithRedirectValidation — per-hop redirect re-validation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    lookupMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("does not follow a redirect from a validated public URL to a private/metadata IP", async () => {
    // Hop 1: example.com resolves publicly and 302s to the metadata endpoint.
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.10" }]);
    const fetchMock = vi.fn(async () =>
      fakeResponse({
        status: 302,
        remoteAddress: "203.0.113.10",
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    // Hop 2 (would-be): the metadata hostname resolves to a private IP.
    lookupMock.mockResolvedValueOnce([{ address: "169.254.169.254" }]);

    await expect(
      fetchWithRedirectValidation("https://example.com/"),
    ).rejects.toMatchObject({ code: "PRIVATE_IP_DETECTED" });

    // The redirect target was never actually fetched.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("follows a redirect chain between two validated public hosts", async () => {
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.10" }]);
    lookupMock.mockResolvedValueOnce([{ address: "203.0.113.20" }]);

    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () =>
        fakeResponse({
          status: 302,
          remoteAddress: "203.0.113.10",
          headers: { location: "https://cdn.example.com/final.xml" },
        }),
      )
      .mockImplementationOnce(async () =>
        fakeResponse({ status: 200, remoteAddress: "203.0.113.20" }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const response = await fetchWithRedirectValidation("https://example.com/");
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after too many redirects instead of looping forever", async () => {
    lookupMock.mockResolvedValue([{ address: "203.0.113.10" }]);
    let hop = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        hop += 1;
        return fakeResponse({
          status: 302,
          remoteAddress: "203.0.113.10",
          headers: { location: `https://example.com/hop-${hop}` },
        });
      }),
    );

    await expect(
      fetchWithRedirectValidation("https://example.com/", {}, 3),
    ).rejects.toMatchObject({ code: "TOO_MANY_REDIRECTS" });
  });
});
