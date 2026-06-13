import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("account settings routes", () => {
  it("uses /account as a redirect entry point to the profile settings subpage", () => {
    const page = read("app/pages/account/index.vue");

    expect(page).toContain('definePageMeta({ middleware: "auth"');
    expect(page).toContain('localePath("/account/profile")');
    expect(page).toContain("navigateTo");
  });

  it("provides real settings subpages that share the settings shell", () => {
    const routes = [
      "app/pages/account/profile.vue",
      "app/pages/account/email.vue",
      "app/pages/account/security.vue",
      "app/pages/account/mcp/index.vue",
      "app/pages/account/mcp/setup.vue",
      "app/pages/account/sessions.vue",
    ];

    for (const route of routes) {
      expect(existsSync(route), `${route} should exist`).toBe(true);
      expect(read(route)).toContain("AccountSettingsShell");
    }
  });

  it("renders the settings nav as an unframed side nav", () => {
    const shell = read("app/components/app/AccountSettingsShell.vue");

    expect(shell).toContain("/account/profile");
    expect(shell).toContain("/account/mcp/setup");
    expect(shell).toContain("border-l-2");
    expect(shell).not.toContain("prototype-card");
    expect(shell).not.toContain("bg-card p-");
  });

  it("keeps existing Better Auth account operations on dedicated pages", () => {
    expect(read("app/pages/account/profile.vue")).toContain("updateUser");
    expect(read("app/pages/account/email.vue")).toContain("changeEmail");
    expect(read("app/pages/account/security.vue")).toContain("changePassword");
  });

  it("adds an MCP setup guide with OAuth client examples and scopes", () => {
    const setup = read("app/pages/account/mcp/setup.vue");

    expect(setup).toContain("ChatGPT Apps");
    expect(setup).toContain("Claude Code");
    expect(setup).toContain("Codex");
    expect(setup).toContain("Custom MCP");
    expect(setup).toContain("/api/oauth/authorize");
    expect(setup).toContain("rankheld:project:read");
    expect(setup).toContain("offline_access");
  });
});
