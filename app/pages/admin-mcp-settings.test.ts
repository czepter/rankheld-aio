import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

const page = () => read("app/pages/admin/settings.vue");
const endpoint = () => read("server/api/admin/mcp-status.get.ts");

describe("admin settings: admin MCP card", () => {
  it("reads its state from the session-authed status endpoint, not the transport", () => {
    // /api/admin/mcp is the bearer-token JSON-RPC transport; the browser must
    // never be pointed at it. The card's data comes from the sibling route.
    expect(page()).toContain(
      'useFetch<AdminMcpStatus>(\n  "/api/admin/mcp-status",\n)',
    );
  });

  it("never renders the bearer token — only the header name the operator needs", () => {
    expect(page()).toContain("Authorization: Bearer $ADMIN_MCP_TOKEN");
    expect(page()).not.toContain("ADMIN_MCP_TOKEN}}");
    expect(page()).not.toMatch(/mcpStatus.*\.token/);
  });

  it("keeps the token out of the status endpoint's response shape", () => {
    const source = endpoint();

    expect(source).toContain(
      "configured: Boolean(process.env.ADMIN_MCP_TOKEN)",
    );
    // A `token:` field here would put the live secret into an HTML payload.
    expect(source).not.toMatch(/token:\s*process\.env\.ADMIN_MCP_TOKEN/);
  });

  it("shows the copyable server URL and flags destructive tools", () => {
    const source = page();

    expect(source).toContain("copyMcpUrl");
    expect(source).toContain("admin.settings.mcp.serverUrl");
    expect(source).toContain("tool.destructive");
    expect(source).toContain("admin.settings.mcp.destructive");
  });

  it("warns when the surface is unconfigured instead of silently offering a dead URL", () => {
    expect(page()).toContain("admin.settings.mcp.unconfiguredHint");
  });

  it("localizes every card string in both locales", () => {
    const de = read("i18n/locales/de.ts");
    const en = read("i18n/locales/en.ts");
    const keys = [
      "heading:",
      "body:",
      "serverUrl:",
      "copy:",
      "copied:",
      "copyFailed:",
      "authHint:",
      "unconfiguredHint:",
      "toolsHeading:",
      "destructive:",
    ];

    for (const locale of [de, en]) {
      const mcpBlock = locale.slice(locale.indexOf("      mcp: {"));
      expect(mcpBlock.length).toBeGreaterThan(0);
      for (const key of keys) {
        expect(mcpBlock.slice(0, 1200)).toContain(key);
      }
    }
  });
});
