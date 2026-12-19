import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { MCP_SCOPES } from "../../server/utils/mcp/metadata";

const read = (path: string) => readFileSync(path, "utf8");

describe("oauth-consent page", () => {
  it("requires an authenticated session", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain('middleware: "auth"');
  });

  it("submits consent via $fetch, not a plain form POST", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).not.toContain("<form");
    expect(page).not.toContain('action="/api/oauth/consent"');
    expect(page).toContain('$fetch<{ redirect: string }>("/api/oauth/consent"');
    expect(page).toContain('method: "POST"');
  });

  it("sends X-Requested-With: fetch so the server returns a redirect target instead of a 302", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain('"X-Requested-With": "fetch"');
  });

  it("navigates to the server-returned redirect via window.location.assign", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain("window.location.assign(res.redirect)");
  });

  it("the Allow button calls submitConsent('approve') and Deny calls submitConsent('deny')", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain("@click=\"submitConsent('approve')\"");
    expect(page).toContain("@click=\"submitConsent('deny')\"");
  });

  it("builds the fetch body from decision plus every hidden field", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain("const body: Record<string, string> = { decision }");
    expect(page).toContain(
      "for (const field of HIDDEN_FIELDS) body[field] = queryString(field)",
    );
  });

  it("carries every original authorize param as a hidden field", () => {
    const page = read("app/pages/oauth-consent.vue");
    for (const field of [
      "response_type",
      "client_id",
      "redirect_uri",
      "code_challenge",
      "code_challenge_method",
      "state",
      "scope",
      "resource",
      "prompt",
    ]) {
      expect(page).toContain(field);
    }
  });

  it("has separate approve and deny buttons sharing the decision function", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain("submitConsent('approve')");
    expect(page).toContain("submitConsent('deny')");
  });

  it("shows a verified badge or an explicit unverified warning, never trusting client_name alone for trust styling", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain("verifiedOrigin");
    expect(page).toContain("Unverified");
  });

  it("never reads client_name/verified_origin from its own query string for display — both are attacker-controllable there", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).not.toContain('queryString("client_name")');
    expect(page).not.toContain('queryString("verified_origin")');
    expect(page).not.toMatch(/route\.query\.client_name/);
    expect(page).not.toMatch(/route\.query\.verified_origin/);
  });

  it("fetches clientName/verifiedOrigin from the server by client_id instead", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain("useFetch");
    expect(page).toContain("/api/oauth/client-info");
    expect(page).toContain('client_id: queryString("client_id")');
    expect(page).toContain("clientInfo.value?.clientName");
    expect(page).toContain("clientInfo.value?.verifiedOrigin");
  });

  it("lets the user pick the scopes and sends the choice with the decision", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain('resource: queryString("resource")');
    expect(page).toContain('type="checkbox"');
    expect(page).toContain('v-model="granted"');
    expect(page).toContain('body.granted_scope = granted.value.join(" ")');
    expect(page).toContain("granted.length === 0");
  });

  it("renders human-readable scope labels, not raw scope strings, for every known scope", () => {
    const page = read("app/pages/oauth-consent.vue");
    // Every scope the user-facing MCP can ask for, taken from the server's list.
    for (const scope of MCP_SCOPES) {
      // A key with a colon is quoted, `offline_access` is not.
      expect(page).toContain(scope.includes(":") ? `"${scope}":` : `${scope}:`);
    }
  });

  it("offers every user scope in the client configuration of the account page", () => {
    const page = read("app/pages/account/mcp/index.vue");
    for (const scope of MCP_SCOPES) {
      expect(page).toContain(`"${scope}",`);
    }
  });
});
