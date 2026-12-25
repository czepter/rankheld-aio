// The worker gets no BETTER_AUTH_SECRET, and better-auth throws at import time
// in production without one. So none of it may end up in the worker's bundle.

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildWorkerBundle, importChain } from "#server/test/worker-bundle";

describe("worker bundle", () => {
  let bundle: ReturnType<typeof buildWorkerBundle>;

  beforeAll(() => {
    bundle = buildWorkerBundle();
  }, 60_000);

  afterAll(() => bundle?.remove());

  it("contains neither server/utils/auth.ts nor better-auth", () => {
    const inputs = Object.keys(bundle.metafile.inputs);
    // Otherwise the list below could be empty because the paths changed shape.
    expect(inputs).toContain("server/services/projects/access.ts");

    // Covers better-auth itself and its scoped @better-auth/* packages.
    const forbidden = inputs.filter(
      (path) =>
        path === "server/utils/auth.ts" ||
        /node_modules\/(@better-auth\/|better-auth\/)/.test(path),
    );
    const first = forbidden.includes("server/utils/auth.ts")
      ? "server/utils/auth.ts"
      : forbidden[0];

    expect(
      forbidden.length,
      first && `imported through\n  ${importChain(bundle.metafile, first)}`,
    ).toBe(0);
  });
});
