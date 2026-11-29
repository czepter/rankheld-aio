import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function hasAncestorTsconfig(start) {
  let current = start;
  while (dirname(current) !== current) {
    current = dirname(current);
    if (existsSync(join(current, "tsconfig.json"))) return true;
  }
  return false;
}

/**
 * Vite's TypeScript transform also loads `tsconfig.json` files from ancestor
 * directories. In a checkout nested inside another one (a git worktree below
 * the main checkout) it reads the outer file, whose `extends` points at a
 * `.nuxt/` folder that may not exist there, and every transform fails with
 * TSCONFIG_ERROR. Switch the lookup off in that case only. Aliases are declared
 * explicitly, so the transform needs nothing from tsconfig. A normal checkout
 * (CI included) keeps Vite's default.
 *
 * Typed loosely: Vite accepts `tsconfig` on `oxc`, but the option type Nuxt
 * sees does not declare it.
 *
 * @type {Record<string, never>}
 */
export const nestedCheckoutOxcOptions = /** @type {Record<string, never>} */ (
  hasAncestorTsconfig(repoRoot) ? { tsconfig: false } : {}
);

/**
 * Vite's dependency scan and pre-bundling run Rolldown, which does the same
 * ancestor lookup; without this the dev server skips pre-bundling.
 *
 * @type {Record<string, never>}
 */
export const nestedCheckoutRolldownOptions =
  /** @type {Record<string, never>} */ (
    hasAncestorTsconfig(repoRoot) ? { tsconfig: false } : {}
  );
