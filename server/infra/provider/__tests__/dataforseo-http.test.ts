import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DataForSeoTransportError,
  dataForSeoRequest,
  isDataForSeoConfigured,
  setDataForSeoTransport,
  type DataForSeoConfig,
} from "../dataforseo-http";

const config: DataForSeoConfig = {
  login: "login",
  password: "secret",
  baseUrl: "https://api.example.test",
};

afterEach(() => setDataForSeoTransport(null));

describe("isDataForSeoConfigured", () => {
  it("needs both login and password", () => {
    expect(isDataForSeoConfigured({ login: "a", password: "b" })).toBe(true);
    expect(isDataForSeoConfigured({ login: "a", password: " " })).toBe(false);
    expect(isDataForSeoConfigured({ login: "", password: "b" })).toBe(false);
  });
});

describe("dataForSeoRequest", () => {
  it("sends nothing without credentials", async () => {
    const transport = vi.fn();
    setDataForSeoTransport(transport);
    await expect(
      dataForSeoRequest(
        "GET",
        "/v3/x",
        undefined,
        {},
        { ...config, password: "" },
      ),
    ).rejects.toMatchObject({ kind: "not_configured" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("sends basic auth and a JSON body, and returns the parsed answer", async () => {
    const transport = vi.fn(async () => ({ status: 200, json: { ok: 1 } }));
    setDataForSeoTransport(transport);
    const result = await dataForSeoRequest(
      "POST",
      "/v3/x",
      [{ a: 1 }],
      {},
      config,
    );
    expect(result).toEqual({ ok: 1 });
    const request = (
      transport.mock.calls[0] as unknown as [
        {
          url: string;
          headers: Record<string, string>;
          body: string;
        },
      ]
    )[0];
    expect(request.url).toBe("https://api.example.test/v3/x");
    expect(request.headers.Authorization).toBe(
      `Basic ${Buffer.from("login:secret").toString("base64")}`,
    );
    expect(request.headers["Content-Type"]).toBe("application/json");
    expect(request.body).toBe('[{"a":1}]');
  });

  it("reports an HTTP error status with the status", async () => {
    setDataForSeoTransport(async () => ({ status: 402, json: null }));
    await expect(
      dataForSeoRequest("GET", "/v3/x", undefined, {}, config),
    ).rejects.toMatchObject({ kind: "http", httpStatus: 402 });
  });

  it("reports a connection failure as such", async () => {
    setDataForSeoTransport(async () => {
      throw new Error("ECONNRESET");
    });
    await expect(
      dataForSeoRequest("GET", "/v3/x", undefined, {}, config),
    ).rejects.toMatchObject({ kind: "connection" });
  });

  it("reports a timeout and does not retry by itself", async () => {
    const transport = vi.fn(
      (request: { signal: AbortSignal }) =>
        new Promise<never>((_resolve, reject) => {
          request.signal.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        }),
    );
    setDataForSeoTransport(transport);
    const error = await dataForSeoRequest(
      "GET",
      "/v3/x",
      undefined,
      { timeoutMs: 20 },
      config,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DataForSeoTransportError);
    expect((error as DataForSeoTransportError).kind).toBe("timeout");
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
