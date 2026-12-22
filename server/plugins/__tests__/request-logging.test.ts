import { beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "tok_ABC-123_xyz";

const logged: { obj: Record<string, unknown>; msg: string }[] = [];
const captured: unknown[] = [];
const hooks = new Map<string, (...args: never[]) => void>();

vi.mock("#server/infra/logger", () => ({
  getLogger: () => ({
    error: (obj: Record<string, unknown>, msg: string) =>
      logged.push({ obj, msg }),
    warn: () => undefined,
    info: () => undefined,
    debug: () => undefined,
  }),
  createLogger: () => ({}),
}));
vi.mock("#server/infra/sentry", () => ({
  initErrorTracking: () => Promise.resolve(false),
  captureError: (error: unknown) => captured.push(error),
}));

describe("request logging error hook", () => {
  beforeEach(async () => {
    logged.length = 0;
    captured.length = 0;
    hooks.clear();
    vi.resetModules();
    vi.stubGlobal("defineNitroPlugin", (fn: (app: unknown) => void) => {
      fn({
        hooks: { hook: (name: string, cb: never) => hooks.set(name, cb) },
      });
    });
    await import("../01-request-logging");
  });

  function run(path: string, statusCode: number) {
    const error = Object.assign(new Error(`Page not found: ${path}`), {
      statusCode,
      statusMessage: `Page not found: ${path}`,
      data: { path },
    });
    const event = { path, method: "GET", context: {} };
    (hooks.get("error") as (e: unknown, c: unknown) => void)(error, { event });
    return error;
  }

  it.each([
    `/de/invite/${TOKEN}`,
    `/invite/${TOKEN}/x`,
    `/api/invitations/${TOKEN}/x`,
  ])("keeps the token out of the log line for %s", (path) => {
    const original = run(path, 404);

    expect(logged).toHaveLength(1);
    expect(JSON.stringify(logged[0]!.obj)).not.toContain(TOKEN);
    expect(
      (logged[0]!.obj.err as { stack?: string }).stack ?? "",
    ).not.toContain(TOKEN);
    // The response is rendered from the original, which must stay as it was.
    expect(original.message).toContain(TOKEN);
  });

  it("sends the redacted copy to the tracker for a 5xx", () => {
    run(`/invite/${TOKEN}/x`, 500);
    expect(captured).toHaveLength(1);
    expect((captured[0] as Error).message).not.toContain(TOKEN);
  });
});
