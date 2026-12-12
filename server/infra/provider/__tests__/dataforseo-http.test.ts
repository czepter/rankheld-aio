import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DataForSeoTransportError,
  dataForSeoRequest,
  isDataForSeoConfigured,
  isPreSendFailure,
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
      throw new Error("connect ECONNREFUSED 127.0.0.1:443");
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

  describe("with the real transport", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("reports a timeout while the body is read as a timeout, not as an empty answer", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          status: 200,
          json: async () => {
            const error = new Error("The operation was aborted");
            error.name = "TimeoutError";
            throw error;
          },
        })),
      );
      const error = await dataForSeoRequest(
        "GET",
        "/v3/x",
        undefined,
        {},
        config,
      ).catch((e: unknown) => e);
      expect((error as DataForSeoTransportError).kind).toBe("timeout");
    });

    it("reports a connection that breaks while the body is read as lost after sending", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          status: 200,
          json: async () => {
            throw new TypeError("terminated", {
              cause: Object.assign(new Error("read ECONNRESET"), {
                code: "ECONNRESET",
              }),
            });
          },
        })),
      );
      const error = await dataForSeoRequest(
        "GET",
        "/v3/x",
        undefined,
        {},
        config,
      ).catch((e: unknown) => e);
      expect((error as DataForSeoTransportError).kind).toBe("connection_lost");
    });

    it("treats a 200 whose body is not JSON as a connection lost after sending", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          status: 200,
          json: async () => {
            throw new SyntaxError("Unexpected token <");
          },
        })),
      );
      const error = await dataForSeoRequest(
        "POST",
        "/v3/x/task_post",
        [{}],
        {},
        config,
      ).catch((e: unknown) => e);
      expect(error).toMatchObject({ kind: "connection_lost" });
    });

    it("still returns the status for a body that is not JSON", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          status: 502,
          json: async () => {
            throw new SyntaxError("Unexpected token <");
          },
        })),
      );
      const error = await dataForSeoRequest(
        "GET",
        "/v3/x",
        undefined,
        {},
        config,
      ).catch((e: unknown) => e);
      expect(error).toMatchObject({ kind: "http", httpStatus: 502 });
    });
  });
});

describe("isPreSendFailure", () => {
  it("accepts only failures that happen before anything is sent", () => {
    expect(
      isPreSendFailure(new Error("connect ECONNREFUSED 1.2.3.4:443")),
    ).toBe(true);
    expect(
      isPreSendFailure(
        new TypeError("fetch failed", {
          cause: Object.assign(new Error("getaddrinfo ENOTFOUND x"), {
            code: "ENOTFOUND",
          }),
        }),
      ),
    ).toBe(true);
    expect(isPreSendFailure(new Error("read ECONNRESET"))).toBe(false);
    expect(isPreSendFailure(new Error("socket hang up"))).toBe(false);
    expect(isPreSendFailure("nope")).toBe(false);
  });
});
