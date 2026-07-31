// This test freezes server/api/dev/auto-login.post.ts's current behavior
// exactly. Sub-project 5 moves this endpoint's user lookup onto the service
// layer; this snapshot is the gate that move must reproduce byte-for-byte.
//
// import.meta.dev is a Nuxt build-time macro with no Vitest transform —
// under this harness it is always `undefined` (verified by probe), so the
// route's `!import.meta.dev` guard always trips and every request 404s
// before the (now-service-backed) user lookup ever runs. That guard is
// untouched by the rewire, so this is the full behavior this test can pin
// from outside a Nuxt build; the db-backed lookup below the guard is
// exercised by the service layer's own contract instead.

import { beforeAll, expect, it } from "vitest";

import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

describeIntegration("POST /api/dev/auto-login characterization", () => {
  let handler: typeof import("#server/api/dev/auto-login.post").default;

  beforeAll(async () => {
    handler = (await import("#server/api/dev/auto-login.post")).default;
  });

  it("404s outside a dev build regardless of NODE_ENV", async () => {
    await withCleanDb(async () => {
      await expect(
        callEndpoint(handler, { method: "POST" }),
      ).rejects.toMatchObject({ statusCode: 404, statusMessage: "Not Found" });
    });
  });
});
