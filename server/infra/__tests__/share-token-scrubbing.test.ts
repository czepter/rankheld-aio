/* A share token is a credential: it must not reach a log or the error tracker. */
import { describe, expect, it } from "vitest";

import { redactError, redactPath } from "#server/infra/redact-path";
import { scrubEvent } from "#server/infra/sentry";

const TOKEN = "Zk3qp9vL2mN8xR5tY7uW1aB4cD6eF0gH2iJ4kL6mN8o";

describe("share token redaction", () => {
  it.each([
    [`/s/${TOKEN}`, "/s/[token]"],
    [`/en/s/${TOKEN}`, "/en/s/[token]"],
    [`/api/share/${TOKEN}`, "/api/share/[token]"],
    ["/api/share/short", "/api/share/[token]"],
    [`/s/${TOKEN}/_payload.json`, "/s/[token]/_payload.json"],
    [
      `https://app.example/en/s/${TOKEN}?x=1`,
      "https://app.example/en/s/[token]?x=1",
    ],
    [`GET /api/share/${TOKEN}`, "GET /api/share/[token]"],
    [`/x?u=%2Fs%2F${TOKEN}&y=1`, "/x?u=%2Fs%2F[token]&y=1"],
    [`/x?u=%2Fen%2Fs%2F${TOKEN}`, "/x?u=%2Fen%2Fs%2F[token]"],
    [
      `/__nuxt_error?url=%252Fapi%252Fshare%252F${TOKEN}`,
      "/__nuxt_error?url=%252Fapi%252Fshare%252F[token]",
    ],
    /* A mail gateway may encode `-` and `_`; the page still opens then. */
    ["/s/abcdefghij%2Dklmnopqrst%5Fuvwxyz0123456789ABCDEFG", "/s/[token]"],
    [
      "/api/share/abcdefghij%2Dklmnopqrst%255Fuvwxyz0123456789ABCDEFG?x=1",
      "/api/share/[token]?x=1",
    ],
  ])("%s -> %s", (path, expected) => {
    expect(redactPath(path)).toBe(expected);
  });

  it.each([
    "/s/about",
    "/docs/s/getting-started",
    "/api/projects/p/share-links",
    "/api/projects/p/share-links/clh3k2j4h0000abcd1234efgh",
    "/project/p/s/x",
    "/sharing/s",
  ])("leaves %s alone", (path) => {
    expect(redactPath(path)).toBe(path);
  });

  it("removes the token from an error and from an error event", () => {
    const error = new Error(`Page not found: /s/${TOKEN}`);
    expect((redactError(error) as Error).message).not.toContain(TOKEN);
    const event = scrubEvent({
      transaction: `GET /api/share/${TOKEN}`,
      request: {
        url: `https://app.example/en/s/${TOKEN}`,
        headers: { referer: `https://app.example/s/${TOKEN}` },
      },
    });
    expect(JSON.stringify(event)).not.toContain(TOKEN);
  });
});
