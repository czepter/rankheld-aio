/**
 * System context for privileged, unauthenticated call paths (BullMQ worker
 * processors, backfills, cron jobs — anything that acts with no signed-in
 * user).
 *
 * Project-scoped services take `userId: string` as their first parameter and
 * enforce ownership internally via `requireOwnedProject`
 * (server/services/projects/ownership.ts). Because that parameter is
 * required, forgetting the ownership check is a type error, not a silent
 * data leak. Workers have no user to check ownership against, so they need a
 * distinct actor type that:
 *
 *  - cannot be produced by accident (no magic string, no object literal a
 *    caller could hand-roll and pass off as the real thing),
 *  - is visible at the call site as a deliberate bypass, and
 *  - still requires the caller to say *why* it's bypassing ownership, so a
 *    grep for `asSystem(` enumerates every privileged path in the repo.
 *
 * `SystemContext` is a branded type: the brand is a `unique symbol` that
 * exists only in this module's type space. TypeScript will not structurally
 * match a plain `{ kind: "system", reason: string }` object literal against
 * it (the brand property has type `typeof SYSTEM_BRAND`, and nothing outside
 * this file can name that symbol type), so the only way to *statically*
 * produce a `SystemContext` is to call `asSystem`.
 *
 * Limits: the brand is a compile-time device, not a runtime one. Nothing
 * stops `{ kind: "system", reason: "x" } as unknown as SystemContext` — a
 * deliberate `as`-cast can always forge the shape. That's true of every
 * branded-type pattern in TypeScript; branding narrows what typechecks
 * without a cast, it does not make forgery physically impossible. The
 * property this design actually delivers is the one asked for: an
 * *accidental* bypass (passing the wrong value where a userId was expected,
 * or copy-pasting a call site) is a type error, and every *deliberate*
 * bypass is grep-able via `asSystem(`. A caller willing to write an `as`
 * cast is indistinguishable from one willing to fake any other guard in the
 * codebase, so runtime-forgery-proofing was not a design goal here.
 */

const SYSTEM_BRAND: unique symbol = Symbol("SystemContext");

export interface SystemContext {
  readonly [SYSTEM_BRAND]: true;
  readonly reason: string;
}

/**
 * Construct a system context for a privileged, unauthenticated call path.
 * `reason` identifies which path is acting (e.g. "gsc-backfill",
 * "serp-worker") — it is not decoration, it is what makes
 * `rg "asSystem\("` a complete inventory of every ownership-check bypass in
 * the codebase.
 */
export function asSystem(reason: string): SystemContext {
  return { [SYSTEM_BRAND]: true, reason };
}

export function isSystemContext(value: unknown): value is SystemContext {
  return (
    typeof value === "object" &&
    value !== null &&
    SYSTEM_BRAND in value &&
    (value as Record<symbol, unknown>)[SYSTEM_BRAND] === true
  );
}

/**
 * A caller is either a real user (their userId) or a system context. Any
 * service that currently takes `userId: string` as its first parameter can
 * widen to `Actor` to become worker-callable without weakening the
 * per-request guarantee for user callers.
 */
export type Actor = string | SystemContext;
