import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { readRobotsBlocked } from "../page-status-check";

const connectMock = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (host: string) => [
    {
      address: host === "internal.test" ? "169.254.169.254" : "93.184.216.34",
      family: 4,
    },
  ]),
}));
vi.mock("#server/infra/outbound/safe-fetch", async (importActual) => {
  const actual =
    await importActual<typeof import("#server/infra/outbound/safe-fetch")>();
  return {
    ...actual,
    safeFetch: actual.createSafeFetch({ connect: connectMock }),
  };
});

// The module's DB-backed services are irrelevant here; stub them so importing
// it does not open a pool.
vi.mock("#server/services/pages/status-check", () => ({}));
vi.mock("#server/services/events/project-events", () => ({}));

function answer(status: number, body = "", headers: HeadersInit = {}) {
  connectMock.mockImplementation(async () => ({
    status,
    headers: new Headers(headers),
    body: Readable.from([Buffer.from(body)]),
  }));
}

const blocked = (path: string) => readRobotsBlocked(`https://ok.test${path}`);

describe("readRobotsBlocked", () => {
  beforeEach(() => {
    connectMock.mockReset();
  });

  it("answers for the googlebot group, and * only without one", async () => {
    answer(
      200,
      "User-agent: googlebot\nDisallow: /a\nUser-agent: *\nDisallow: /b",
    );

    await expect(blocked("/a")).resolves.toBe(true);
    await expect(blocked("/b")).resolves.toBe(false);

    answer(200, "User-agent: *\nDisallow: /b");
    await expect(blocked("/b")).resolves.toBe(true);
  });

  it("is false when there is no robots.txt", async () => {
    answer(404, "User-agent: *\nDisallow: /");

    await expect(blocked("/a")).resolves.toBe(false);
  });

  it("is unknown when robots.txt is unreachable", async () => {
    answer(503);
    await expect(blocked("/a")).resolves.toBeNull();

    connectMock.mockRejectedValue(new Error("ECONNRESET"));
    await expect(blocked("/a")).resolves.toBeNull();
  });

  it("is unknown when robots.txt does not answer in time", async () => {
    vi.useFakeTimers();
    try {
      connectMock.mockImplementation(
        (_url: URL, _ip: string, { signal }: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () =>
              reject(new Error("aborted")),
            );
          }),
      );

      const pending = blocked("/a");
      await vi.advanceTimersByTimeAsync(10_000);

      await expect(pending).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows the page when robots.txt is a 4xx other than 404", async () => {
    answer(403, "User-agent: *\nDisallow: /");
    await expect(blocked("/a")).resolves.toBe(false);

    answer(410, "User-agent: *\nDisallow: /");
    await expect(blocked("/a")).resolves.toBe(false);
  });

  it("does not connect to an internal redirect target", async () => {
    answer(302, "", { location: "http://internal.test/robots.txt" });

    await expect(blocked("/a")).resolves.toBeNull();
    expect(connectMock).toHaveBeenCalledTimes(1);
  });

  it("is false when the redirects never end", async () => {
    answer(302, "", { location: "/robots.txt" });

    await expect(blocked("/a")).resolves.toBe(false);
  });

  it("reads an oversize file up to the limit, dropping the cut line", async () => {
    const filler = "# padding\n".repeat(52_400);
    // The cut falls inside the last rule, which would otherwise read as "/".
    const head = "User-agent: *\nDisallow: /kept\n";
    const pad = "#".repeat(512 * 1024 - head.length - "\nDisallow: /".length);
    answer(200, `${head}${pad}\nDisallow: /private\n${filler}`);

    await expect(blocked("/kept")).resolves.toBe(true);
    await expect(blocked("/other")).resolves.toBe(false);
  });
});
