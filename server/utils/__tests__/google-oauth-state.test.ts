import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GA_OAUTH_SCOPES } from "#server/services/analytics/ga-fields";
import { createGaOAuthState, verifyGaOAuthState } from "#server/utils/ga-oauth";
import { createOAuthState, verifyOAuthState } from "#server/utils/gsc-oauth";
import {
  decryptToken,
  encryptToken,
  isGoogleOAuthConfigured,
} from "#server/utils/google-oauth";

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

  it("encrypts with GSC_TOKEN_ENC_KEY_LEGACY when valid 64-hex so existing installs and v0.3.1 rollback stay readable, using GSC_TOKEN_ENC_KEY as decrypt fallback", async () => {
    const oldKey = "11".repeat(32);
    const newKey = "22".repeat(32);

    // Token stored before the upgrade (encrypted with the old 64-hex key)
    process.env.GSC_TOKEN_ENC_KEY = oldKey;
    const legacyCiphertext = await encryptToken("existing-refresh-token");

    // Token encrypted with the new key
    process.env.GSC_TOKEN_ENC_KEY = newKey;
    const primaryCiphertext = await encryptToken("primary-key-token");

    // Upgraded Coolify stack: primary is SERVICE_HEX_64_GSCTOKEN, legacy is old 64-hex key
    process.env.GSC_TOKEN_ENC_KEY = newKey;
    process.env.GSC_TOKEN_ENC_KEY_LEGACY = oldKey;

    // Both existing legacy tokens and primary-encrypted tokens decrypt cleanly
    await expect(decryptToken(legacyCiphertext)).resolves.toBe(
      "existing-refresh-token",
    );
    await expect(decryptToken(primaryCiphertext)).resolves.toBe(
      "primary-key-token",
    );

    // New encryptions MUST use GSC_TOKEN_ENC_KEY_LEGACY (valid 64-hex), so a
    // rollback to v0.3.1 (which only reads oldKey) can still decrypt them!
    const newlyEncrypted = await encryptToken("post-upgrade-token");
    process.env.GSC_TOKEN_ENC_KEY = oldKey;
    delete process.env.GSC_TOKEN_ENC_KEY_LEGACY;
    await expect(decryptToken(newlyEncrypted)).resolves.toBe(
      "post-upgrade-token",
    );
  });

  it("works when only GSC_TOKEN_ENC_KEY_LEGACY is a usable 64-hex key", async () => {
    const origId = process.env.GOOGLE_CLIENT_ID;
    const origSecret = process.env.GOOGLE_CLIENT_SECRET;
    const origState = process.env.OAUTH_STATE_SECRET;
    try {
      const oldKey = "44".repeat(32);
      process.env.GSC_TOKEN_ENC_KEY = "not-a-hex-key";
      process.env.GSC_TOKEN_ENC_KEY_LEGACY = oldKey;
      process.env.GOOGLE_CLIENT_ID = "id";
      process.env.GOOGLE_CLIENT_SECRET = "secret";
      process.env.OAUTH_STATE_SECRET = "state-secret";

      expect(isGoogleOAuthConfigured()).toBe(true);
      const cipher = await encryptToken("only-legacy-works");
      await expect(decryptToken(cipher)).resolves.toBe("only-legacy-works");
    } finally {
      process.env.GOOGLE_CLIENT_ID = origId;
      process.env.GOOGLE_CLIENT_SECRET = origSecret;
      process.env.OAUTH_STATE_SECRET = origState;
    }
  });

  it("accepts a 128-hex GSC_TOKEN_ENC_KEY (Coolify pre-v4.0.0 SERVICE_HEX_64) using the first 64 hex chars", async () => {
    const first64 = "ab".repeat(32);
    const second64 = "cd".repeat(32);
    process.env.GSC_TOKEN_ENC_KEY = `${first64}${second64}`;
    process.env.GSC_TOKEN_ENC_KEY_LEGACY =
      "not-hex-coolify-auto-generated-base64==";

    const cipher = await encryptToken("coolify-pre-v4-token");
    await expect(decryptToken(cipher)).resolves.toBe("coolify-pre-v4-token");

    // Verify the exact derived key equals the first 64 hex characters
    process.env.GSC_TOKEN_ENC_KEY = first64;
    delete process.env.GSC_TOKEN_ENC_KEY_LEGACY;
    await expect(decryptToken(cipher)).resolves.toBe("coolify-pre-v4-token");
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
