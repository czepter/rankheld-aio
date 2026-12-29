const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const HEX_128_RE = /^[0-9a-fA-F]{128}$/;

export type TokenEncryptionKeyEnv = {
  GSC_TOKEN_ENC_KEY?: string;
  GSC_TOKEN_ENC_KEY_LEGACY?: string;
};

export type ResolvedTokenEncryptionKeys = {
  /** 64-char hex key used for encrypting new tokens and tried first on decrypt. */
  encryptKey: string | null;
  /** Distinct secondary 64-char hex key tried as a decrypt fallback, if any. */
  decryptFallbackKey: string | null;
};

/**
 * Normalizes `GSC_TOKEN_ENC_KEY_LEGACY`: accepts only an exact 64-hex string
 * (32 bytes for AES-256-GCM). Non-hex values (such as auto-generated Base64
 * strings on fresh Coolify installs) return `null`.
 */
export function normalizeLegacyTokenKey(
  raw: string | undefined,
): string | null {
  const trimmed = raw?.trim() ?? "";
  return HEX_64_RE.test(trimmed) ? trimmed : null;
}

/**
 * Normalizes `GSC_TOKEN_ENC_KEY`: accepts either 64 hex chars (32 bytes) or
 * 128 hex chars (64 bytes, taking the first 64 hex chars for Coolify versions
 * prior to v4.0.0 where `SERVICE_HEX_64_*` generated 64 random bytes).
 */
export function normalizePrimaryTokenKey(
  raw: string | undefined,
): string | null {
  const trimmed = raw?.trim() ?? "";
  if (HEX_64_RE.test(trimmed)) return trimmed;
  if (HEX_128_RE.test(trimmed)) return trimmed.slice(0, 64);
  return null;
}

/**
 * Resolves active encryption and fallback decryption keys from the environment.
 *
 * When `GSC_TOKEN_ENC_KEY_LEGACY` holds a valid 64-hex key, it is used for
 * encryption so existing installations keep their active key and a rollback to
 * v0.3.1 remains able to decrypt all connections. Otherwise a valid
 * `GSC_TOKEN_ENC_KEY` (64-hex or first 64 chars of 128-hex) is used. Whenever
 * both variables carry distinct valid keys, the other serves as the decryption
 * fallback.
 */
export function resolveTokenEncryptionKeys(
  env: TokenEncryptionKeyEnv | NodeJS.ProcessEnv = process.env,
): ResolvedTokenEncryptionKeys {
  const legacy = normalizeLegacyTokenKey(env.GSC_TOKEN_ENC_KEY_LEGACY);
  const primary = normalizePrimaryTokenKey(env.GSC_TOKEN_ENC_KEY);

  if (legacy) {
    return {
      encryptKey: legacy,
      decryptFallbackKey:
        primary && primary.toLowerCase() !== legacy.toLowerCase()
          ? primary
          : null,
    };
  }
  if (primary) {
    return {
      encryptKey: primary,
      decryptFallbackKey: null,
    };
  }
  return {
    encryptKey: null,
    decryptFallbackKey: null,
  };
}

/** Whether at least one usable 32-byte hex token encryption key is configured. */
export function hasUsableTokenEncryptionKey(
  env: TokenEncryptionKeyEnv | NodeJS.ProcessEnv = process.env,
): boolean {
  return resolveTokenEncryptionKeys(env).encryptKey !== null;
}
