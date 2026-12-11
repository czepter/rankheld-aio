import { beforeEach, describe, expect, it, vi } from "vitest";

import { safeFetchTransport } from "../transport";

const mocks = vi.hoisted(() => ({ safeFetch: vi.fn() }));
vi.mock("#server/infra/outbound/safe-fetch", () => ({
  safeFetch: mocks.safeFetch,
}));

const body = {
  host: "example.com",
  key: "0123456789abcdef0123456789abcdef",
  keyLocation: "https://example.com/0123456789abcdef0123456789abcdef.txt",
  urlList: ["https://example.com/a"],
};

describe("safeFetchTransport", () => {
  beforeEach(() => mocks.safeFetch.mockReset());

  it("POSTs the JSON body through safeFetch without following a redirect", async () => {
    mocks.safeFetch.mockResolvedValue({ error: null, finalStatus: 200 });

    const result = await safeFetchTransport(
      "https://api.indexnow.org/indexnow",
      body,
    );

    expect(result).toEqual({ status: 200, failure: null });
    expect(mocks.safeFetch).toHaveBeenCalledWith(
      "https://api.indexnow.org/indexnow",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json; charset=utf-8" },
        maxRedirects: 0,
        timeoutMs: 10_000,
      }),
    );
  });

  it("passes on the status of an answer, whatever it is", async () => {
    mocks.safeFetch.mockResolvedValue({ error: null, finalStatus: 422 });

    await expect(safeFetchTransport("https://x.test/", body)).resolves.toEqual({
      status: 422,
      failure: null,
    });
  });

  it("tells a timeout from another failure", async () => {
    mocks.safeFetch.mockResolvedValueOnce({
      error: { code: "TIMEOUT", message: "t" },
      finalStatus: null,
    });
    mocks.safeFetch.mockResolvedValueOnce({
      error: { code: "FETCH_FAILED", message: "refused" },
      finalStatus: null,
    });

    await expect(safeFetchTransport("https://x.test/", body)).resolves.toEqual({
      status: null,
      failure: "timeout",
    });
    await expect(safeFetchTransport("https://x.test/", body)).resolves.toEqual({
      status: null,
      failure: "network_error",
    });
  });
});
