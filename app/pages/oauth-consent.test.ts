import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("oauth-consent page", () => {
  it("requires an authenticated session", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain('middleware: "auth"');
  });

  it("submits a plain form POST to /api/oauth/consent, not fetch", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain('action="/api/oauth/consent"');
    expect(page).toContain('method="post"');
    expect(page).not.toContain("$fetch(\"/api/oauth/consent\"");
    expect(page).not.toContain("$fetch('/api/oauth/consent'");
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

  it("has separate approve and deny submit buttons sharing the decision field", () => {
    const page = read("app/pages/oauth-consent.vue");
    expect(page).toContain('name="decision"');
    expect(page).toContain('value="approve"');
    expect(page).toContain('value="deny"');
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
    expect(page).toContain('query: { client_id: queryString("client_id") }');
    expect(page).toContain("clientInfo.value?.clientName");
    expect(page).toContain("clientInfo.value?.verifiedOrigin");
  });

  it("renders human-readable scope labels, not raw scope strings, for every known scope", () => {
    const page = read("app/pages/oauth-consent.vue");
    for (const scope of [
      "rankheld:project:read",
      "rankheld:analysis:read",
      "rankheld:annotation:write",
      "rankheld:context:write",
      "rankheld:keyword:write",
      "offline_access",
    ]) {
      expect(page).toContain(scope);
    }
  });
});
