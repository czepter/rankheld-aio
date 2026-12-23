import { getEnv } from "#server/infra/env";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("legalLinks");

/** A public instance needs both pages linked where accounts are created. */
export default defineNitroPlugin(() => {
  const env = getEnv();
  if (env.NODE_ENV !== "production") return;
  const missing = (
    ["NUXT_PUBLIC_LEGAL_IMPRINT_URL", "NUXT_PUBLIC_LEGAL_PRIVACY_URL"] as const
  ).filter((name) => !env[name]);
  if (missing.length > 0) {
    log.warn({ missing }, "legal links are not configured");
  }
});
