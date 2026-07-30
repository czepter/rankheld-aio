import { assertServerEnv } from "#server/infra/env";

/**
 * Validate the environment before the server serves anything.
 *
 * Numeric filename prefix because Nitro registers plugins in alphabetical
 * order: if another plugin is ever added here that reads configuration, it
 * should run after the check that the configuration is valid.
 *
 * This throws. That is the point — a Nitro plugin that throws aborts startup,
 * so a deployment missing REDIS_URL fails at boot with a message naming
 * REDIS_URL, instead of booting and quietly dialling localhost. The worker
 * process has the same check at the top of its own entry point
 * (server/workers/index.ts); neither entry point imports the other, so both
 * need it.
 */
export default defineNitroPlugin(() => {
  assertServerEnv("server");
});
