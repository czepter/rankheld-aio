import { describe, expect, it } from "vitest";

import {
  resolveClientAddress,
  trustedProxyCount,
} from "#server/utils/client-address";

const PROXY = "10.0.1.5";

describe("resolveClientAddress with one proxy of ours", () => {
  it.each<[string, string | string[] | undefined, string]>([
    ["a header the proxy replaced", "203.0.113.7", "203.0.113.7"],
    [
      "a header the proxy appended to",
      "198.51.100.1, 203.0.113.7",
      "203.0.113.7",
    ],
    [
      "a header sent twice, the proxy's line last",
      ["198.51.100.1, 198.51.100.2", "203.0.113.7"],
      "203.0.113.7",
    ],
    [
      "entries with spaces around them",
      "  198.51.100.1 ,203.0.113.7  ",
      "203.0.113.7",
    ],
    [
      "empty entries between commas",
      "198.51.100.1,, 203.0.113.7,",
      "203.0.113.7",
    ],
    ["an IPv6 entry", "198.51.100.1, 2001:DB8::7", "2001:db8::7"],
    ["an IPv4-mapped IPv6 entry", "::ffff:203.0.113.7", "203.0.113.7"],
  ])("takes the last entry of %s", (_, forwardedFor, expected) => {
    expect(resolveClientAddress({ forwardedFor, peer: PROXY }, 1)).toBe(
      expected,
    );
  });

  it.each<[string, string | string[] | undefined]>([
    ["no header", undefined],
    ["an empty header", ""],
    ["a blank header", "  ,  "],
    ["a last entry that is not an IP", "203.0.113.7, unknown"],
    ["a last entry with a port", "203.0.113.7:4711"],
    ["a last entry that is a host name", "example.com"],
  ])("takes the address of the connection for %s", (_, forwardedFor) => {
    expect(resolveClientAddress({ forwardedFor, peer: PROXY }, 1)).toBe(PROXY);
  });

  it("writes an IPv4-mapped connection address as IPv4", () => {
    expect(
      resolveClientAddress(
        { forwardedFor: undefined, peer: "::ffff:10.0.1.5" },
        1,
      ),
    ).toBe(PROXY);
  });
});

describe("resolveClientAddress with other numbers of proxies", () => {
  it("counts from the right: the second entry from the end with two proxies", () => {
    expect(
      resolveClientAddress(
        { forwardedFor: "198.51.100.1, 203.0.113.7, 10.0.0.9", peer: PROXY },
        2,
      ),
    ).toBe("203.0.113.7");
  });

  it("takes the connection when there are fewer entries than proxies", () => {
    expect(
      resolveClientAddress({ forwardedFor: "203.0.113.7", peer: PROXY }, 2),
    ).toBe(PROXY);
  });

  it("reads no header at all with no proxy", () => {
    expect(
      resolveClientAddress(
        { forwardedFor: "203.0.113.7", peer: "198.51.100.4" },
        0,
      ),
    ).toBe("198.51.100.4");
  });
});

describe("resolveClientAddress without a connection (the page renderer's own call)", () => {
  it("takes the address passed on by the renderer", () => {
    expect(resolveClientAddress({ forwardedFor: "203.0.113.7" }, 1)).toBe(
      "203.0.113.7",
    );
    expect(
      resolveClientAddress({ forwardedFor: "203.0.113.7", peer: "" }, 2),
    ).toBe("203.0.113.7");
  });

  it("has no address when nothing was passed on", () => {
    expect(
      resolveClientAddress({ forwardedFor: undefined }, 1),
    ).toBeUndefined();
    expect(
      resolveClientAddress({ forwardedFor: "nonsense", peer: "" }, 1),
    ).toBeUndefined();
  });
});

describe("TRUSTED_PROXY_COUNT", () => {
  it("defaults to 1", () => {
    expect(trustedProxyCount(undefined)).toBe(1);
    expect(trustedProxyCount("")).toBe(1);
  });

  it.each(["0", "1", "2", " 3 ", "10"])("accepts %j", (raw) => {
    expect(trustedProxyCount(raw)).toBe(Number(raw.trim()));
  });

  it.each(["-1", "1.5", "abc", "1e1", "11", "99", "0x2", "NaN", "Infinity"])(
    "falls back to 1 for %j, so the address is never left to the client",
    (raw) => {
      expect(trustedProxyCount(raw)).toBe(1);
    },
  );
});
