import { describe, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";

const listSearches = vi.hoisted(() => vi.fn(async () => []));
const isProviderConfigured = vi.hoisted(() => vi.fn(() => false));

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/services/research/history", () => ({ listSearches }));
vi.mock("#server/services/provider/configured", () => ({
  isProviderConfigured,
}));

installNitroGlobals();

describe("GET research/searches", () => {
  it("says whether the data provider is set up, next to the searches", async () => {
    await mockSession("user-1");
    const handler = (await import("../[cuid]/research/searches.get")).default;
    const call = () =>
      callEndpoint(handler, {
        params: { cuid: "p1" },
        query: { kind: "domain" },
      });

    expect(await call()).toEqual({ searches: [], providerConfigured: false });
    isProviderConfigured.mockReturnValueOnce(true);
    expect(await call()).toEqual({ searches: [], providerConfigured: true });
    expect(listSearches).toHaveBeenCalledWith("user-1", "p1", "domain");
  });
});
