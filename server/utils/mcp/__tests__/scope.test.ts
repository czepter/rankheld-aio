import { describe, expect, it } from "vitest";

import { hasScope, parseScopes, requireMcpScope } from "../scope";

describe("MCP OAuth scopes", () => {
  it("parses space-separated scopes into a stable unique list", () => {
    expect(
      parseScopes(" rankheld:project:read  offline_access offline_access "),
    ).toEqual(["rankheld:project:read", "offline_access"]);
  });

  it("checks for required scopes", () => {
    const scopes = parseScopes("rankheld:project:read rankheld:analysis:read");

    expect(hasScope(scopes, "rankheld:analysis:read")).toBe(true);
    expect(hasScope(scopes, "rankheld:annotation:write")).toBe(false);
  });

  it("throws a 403-style error when a required scope is missing", () => {
    expect(() =>
      requireMcpScope(["rankheld:project:read"], "rankheld:annotation:write"),
    ).toThrow("Missing required MCP scope: rankheld:annotation:write");
  });
});
