/**
 * Stands in for `nitropack/runtime` in unit tests that run a nuxt-security
 * middleware (see vitest.config.ts). Only what those middlewares read: the
 * storage behind the rate limiter, and the runtime config.
 */
export const storage = new Map<string, unknown>();

export function useStorage() {
  return {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: unknown) =>
      void storage.set(key, value),
  };
}

export function useRuntimeConfig() {
  return { security: {} };
}
