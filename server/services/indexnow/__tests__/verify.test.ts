import { describe, expect, it } from "vitest";

import type {
  SafeFetch,
  SafeFetchResult,
} from "#server/infra/outbound/safe-fetch";

import { createKeyFileVerifier } from "../verify";

const KEY = "0123456789abcdef0123456789abcdef";

type Reply = Partial<SafeFetchResult> & {
  location?: string;
  text?: string;
  contentType?: string | null;
};

/** Answers the nth call with the nth reply, as the real function would. */
function fakeFetch(replies: Reply[]) {
  const calls: Array<{ url: string; options: Parameters<SafeFetch>[1] }> = [];
  const fetchUrl: SafeFetch = async (url, options) => {
    calls.push({ url, options });
    const reply = replies[calls.length - 1] ?? replies.at(-1)!;
    const headers = new Headers();
    if (reply.location) headers.set("location", reply.location);
    const contentType =
      reply.contentType === undefined ? "text/plain" : reply.contentType;
    const status = reply.finalStatus ?? 200;
    // `readBody` decides whether the body is read, as in the real function.
    const read = options?.readBody?.({ url, status, contentType }) ?? false;
    return {
      requestedUrl: url,
      hops: [],
      firstStatus: status,
      finalStatus: status,
      finalUrl: url,
      headers,
      robotsTags: [],
      contentType,
      body: read ? Buffer.from(reply.text ?? "") : null,
      bytesRead: 0,
      truncated: false,
      responseTimeMs: 1,
      error: null,
      ...reply,
    } as SafeFetchResult;
  };
  return { fetchUrl, calls };
}

const verify = (replies: Reply[]) => {
  const fake = fakeFetch(replies);
  return {
    ...fake,
    run: (host = "example.com") =>
      createKeyFileVerifier(fake.fetchUrl)(host, KEY),
  };
};

describe("key file verification", () => {
  it("asks for https://<host>/<key>.txt with a small body limit", async () => {
    const check = verify([{ text: KEY }]);

    await expect(check.run()).resolves.toEqual({ ok: true });
    expect(check.calls).toHaveLength(1);
    expect(check.calls[0]?.url).toBe(`https://example.com/${KEY}.txt`);
    expect(check.calls[0]?.options).toMatchObject({
      maxBytes: 1024,
      maxRedirects: 0,
    });
  });

  it("accepts the key with a trailing line break", async () => {
    await expect(verify([{ text: `${KEY}\n` }]).run()).resolves.toEqual({
      ok: true,
    });
    await expect(verify([{ text: `${KEY}\r\n` }]).run()).resolves.toEqual({
      ok: true,
    });
  });

  it("accepts text/plain with a charset", async () => {
    await expect(
      verify([{ text: KEY, contentType: "text/plain; charset=utf-8" }]).run(),
    ).resolves.toEqual({ ok: true });
  });

  it("refuses another key", async () => {
    await expect(
      verify([{ text: "ffffffffffffffffffffffffffffffff" }]).run(),
    ).resolves.toEqual({ ok: false, error: "key_mismatch" });
  });

  it("refuses a key with more text around it", async () => {
    await expect(verify([{ text: `${KEY} and more` }]).run()).resolves.toEqual({
      ok: false,
      error: "key_mismatch",
    });
  });

  it("names the status of a 404", async () => {
    await expect(verify([{ finalStatus: 404 }]).run()).resolves.toEqual({
      ok: false,
      error: "http_404",
    });
  });

  it("refuses a body that is not served as text/plain", async () => {
    await expect(
      verify([{ text: KEY, contentType: "text/html" }]).run(),
    ).resolves.toEqual({ ok: false, error: "not_text_plain" });
    await expect(
      verify([{ text: KEY, contentType: null }]).run(),
    ).resolves.toEqual({ ok: false, error: "not_text_plain" });
  });

  it("refuses a file that was cut at the size limit", async () => {
    await expect(
      verify([{ text: KEY, truncated: true }]).run(),
    ).resolves.toEqual({ ok: false, error: "too_large" });
  });

  it("follows a redirect that stays on the host", async () => {
    const check = verify([
      { finalStatus: 301, location: `https://example.com/files/${KEY}.txt` },
      { text: KEY },
    ]);

    await expect(check.run()).resolves.toEqual({ ok: true });
    expect(check.calls.map((call) => call.url)).toEqual([
      `https://example.com/${KEY}.txt`,
      `https://example.com/files/${KEY}.txt`,
    ]);
  });

  it("does not follow a redirect to another host, not even to look", async () => {
    const check = verify([
      { finalStatus: 302, location: `https://elsewhere.test/${KEY}.txt` },
      { text: KEY },
    ]);

    await expect(check.run()).resolves.toEqual({
      ok: false,
      error: "redirect_other_host",
    });
    expect(check.calls).toHaveLength(1);
  });

  it("does not treat the www host as the same host", async () => {
    const check = verify([
      { finalStatus: 301, location: `https://www.example.com/${KEY}.txt` },
      { text: KEY },
    ]);

    await expect(check.run("example.com")).resolves.toEqual({
      ok: false,
      error: "redirect_other_host",
    });
  });

  it("gives up on a redirect loop", async () => {
    const check = verify([
      { finalStatus: 302, location: `https://example.com/${KEY}.txt` },
    ]);

    await expect(check.run()).resolves.toEqual({
      ok: false,
      error: "too_many_redirects",
    });
  });

  it("reports a redirect without a location as that status", async () => {
    await expect(verify([{ finalStatus: 302 }]).run()).resolves.toEqual({
      ok: false,
      error: "http_302",
    });
  });

  it("separates a timeout from other fetch failures", async () => {
    await expect(
      verify([
        { finalStatus: null, error: { code: "TIMEOUT", message: "t" } },
      ]).run(),
    ).resolves.toEqual({ ok: false, error: "timeout" });
    await expect(
      verify([
        {
          finalStatus: null,
          error: { code: "PRIVATE_IP_DETECTED", message: "p" },
        },
      ]).run(),
    ).resolves.toEqual({ ok: false, error: "fetch_failed" });
  });
});
