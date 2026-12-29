import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GA_OAUTH_SCOPES } from "#server/services/analytics/ga-fields";
import { createGaOAuthState, verifyGaOAuthState } from "#server/utils/ga-oauth";
import { createOAuthState, verifyOAuthState } from "#server/utils/gsc-oauth";
import { decryptToken, encryptToken } from "#server/utils/google-oauth";

const originalSecret = process.env.OAUTH_STATE_SECRET;
const originalKey = process.env.GSC_TOKEN_ENC_KEY;
const originalLegacyKey = process.env.GSC_TOKEN_ENC_KEY_LEGACY;

describe("OAuth state purposes", () => {
  beforeEach(() => {
    process.env.OAUTH_STATE_SECRET = "test-secret";
  });
  afterEach(() => {
    process.env.OAUTH_STATE_SECRET = originalSecret;
  });

  it("round-trips an analytics state", () => {
    const state = createGaOAuthState("proj-1", {
      returnTo: "settings-integrations",
    });
    expect(verifyGaOAuthState(state)).toEqual({
      projectCuid: "proj-1",
      returnTo: "settings-integrations",
    });
  });

  it("refuses a Search Console state in the analytics callback", () => {
    expect(() => verifyGaOAuthState(createOAuthState("proj-1"))).toThrow();
  });

  it("refuses an analytics state in the Search Console callback", () => {
    expect(() => verifyOAuthState(createGaOAuthState("proj-1"))).toThrow();
  });

  it("refuses a tampered state", () => {
    const state = createGaOAuthState("proj-1");
    expect(() => verifyGaOAuthState(`${state}0`)).toThrow();
  });
});

describe("token encryption", () => {
  beforeEach(() => {
    process.env.GSC_TOKEN_ENC_KEY = "00".repeat(32);
    delete process.env.GSC_TOKEN_ENC_KEY_LEGACY;
  });
  afterEach(() => {
    process.env.GSC_TOKEN_ENC_KEY = originalKey;
    if (originalLegacyKey === undefined) {
      delete process.env.GSC_TOKEN_ENC_KEY_LEGACY;
    } else {
      process.env.GSC_TOKEN_ENC_KEY_LEGACY = originalLegacyKey;
    }
  });

  it("keeps the iv:tag:cipher format", async () => {
    const encrypted = await encryptToken("secret-token");
    expect(encrypted.split(":")).toHaveLength(3);
    expect(await decryptToken(encrypted)).toBe("secret-token");
  });

  it("keeps existing connections readable via GSC_TOKEN_ENC_KEY_LEGACY after switching primary key", async () => {
    const oldKey = "11".repeat(32);
    const newKey = "22".repeat(32);

    // Token stored before the upgrade (encrypted with the old SERVICE_BASE64_GSC_TOKEN 64-hex key)
    process.env.GSC_TOKEN_ENC_KEY = oldKey;
    const legacyCiphertext = await encryptToken("existing-refresh-token");

    // After upgrade: primary key is SERVICE_HEX_64_GSCTOKEN, legacy key holds the old 64-hex key
    process.env.GSC_TOKEN_ENC_KEY = newKey;
    process.env.GSC_TOKEN_ENC_KEY_LEGACY = oldKey;

    await expect(decryptToken(legacyCiphertext)).resolves.toBe(
      "existing-refresh-token",
    );

    // New connections encrypt and decrypt with the new primary key
    const freshCiphertext = await encryptToken("new-refresh-token");
    await expect(decryptToken(freshCiphertext)).resolves.toBe(
      "new-refresh-token",
    );
    // Verify the new token was actually encrypted with the primary key, not legacy
    delete process.env.GSC_TOKEN_ENC_KEY_LEGACY;
    await expect(decryptToken(freshCiphertext)).resolves.toBe(
      "new-refresh-token",
    );
  });

  it("ignores non-hex GSC_TOKEN_ENC_KEY_LEGACY values on fresh Coolify installs", async () => {
    process.env.GSC_TOKEN_ENC_KEY = "33".repeat(32);
    process.env.GSC_TOKEN_ENC_KEY_LEGACY =
      "not-hex-coolify-auto-generated-base64==";

    const encrypted = await encryptToken("fresh-install-token");
    await expect(decryptToken(encrypted)).resolves.toBe("fresh-install-token");

    // Tampered ciphertext still fails cleanly without crashing on legacy key decoding
    await expect(decryptToken(`${encrypted.slice(0, -2)}ff`)).rejects.toThrow();
  });
});

describe("scope lists", () => {
  it("asks for read-only analytics and the account email only", () => {
    expect([...GA_OAUTH_SCOPES]).toEqual([
      "https://www.googleapis.com/auth/analytics.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ]);
  });
});
