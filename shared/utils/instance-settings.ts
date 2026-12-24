import { z } from "zod";

import {
  AI_VISIBILITY_ACCESS_TIERS,
  AI_VISIBILITY_ENGINE_KEYS,
  type AiVisibilityEngineKey,
} from "./ai-visibility";

/**
 * The typed registry of instance-wide settings (RANKH-43). One store for all of
 * them (`instance_settings`, `server/services/settings/instance-settings.ts`):
 * later tasks add their keys here and do not create a second store.
 *
 * - A missing row means the `default` below.
 * - A stored value that no longer fits its `schema` reads as the default, so a
 *   tightened schema never breaks the app.
 * - Secrets never go in here.
 *
 * The three limit keys ship as `null` ("no limit"): a fresh instance refuses
 * nothing for cost until an operator sets one.
 */

/** A USD amount with at most 2 decimals, or null for "no limit". */
const usdLimit = z.number().min(0).max(1_000_000).multipleOf(0.01).nullable();

const ALL_AI_ENGINES: AiVisibilityEngineKey[] = [...AI_VISIBILITY_ENGINE_KEYS];

export const INSTANCE_SETTINGS = {
  /** Most the instance may pay the provider per UTC day. */
  "spend.instanceDailyUsd": { schema: usdLimit, default: null },
  /** Most the instance may pay the provider per UTC month. */
  "spend.instanceMonthlyUsd": { schema: usdLimit, default: null },
  /** What a project may be charged per UTC month when it has no limit of its own. */
  "spend.projectMonthlyDefaultUsd": { schema: usdLimit, default: null },
  /** Ad-hoc requests stop at this share of a limit; scheduled work may use all of it. */
  "spend.adhocCeilingPercent": {
    schema: z.number().int().min(1).max(100),
    default: 90,
  },
  /**
   * Whether users see amounts (their monthly total and limit, prices, what a
   * search cost). Off by default: the product works in units, and money is
   * shown in the admin area. An instance admin using the product's pages is a
   * user here too.
   */
  "spend.ownersSeeAmounts": { schema: z.boolean(), default: false },
  /** Saved keywords one project may keep (RANKH-50). Enforced for every save path. */
  "research.maxSavedKeywordsPerProject": {
    schema: z.number().int().min(1).max(1_000_000),
    default: 25_000,
  },
  /** Most reads one result page preview may fuse (RANKH-51). A request without `reads` uses one; only API callers ask for more. */
  "research.serpPreview.maxReads": {
    schema: z.number().int().min(1).max(3),
    default: 3,
  },
  /** Backlink research (RANKH-54): off until the operator has the provider's backlinks product. */
  "backlinks.enabled": { schema: z.boolean(), default: false },
  /**
   * Project members and invitations (RANKH-81, stage 2a). Off: every member
   * and invitation route and tool answers 404 and nothing changes for anyone.
   */
  "teams.enabled": { schema: z.boolean(), default: false },
  /**
   * New accounts only with an invitation (ADR-014). On by default, so a missing
   * or invalid value keeps registration closed.
   */
  "registration.inviteOnly": { schema: z.boolean(), default: true },
  /**
   * Whether every user may connect an analytics source (RANKH-111). Off: only
   * instance admins. A missing or invalid value means closed.
   */
  "analytics.connectForEveryone": { schema: z.boolean(), default: false },
  /**
   * Who has AI visibility (RANKH-110, ADR-015). `off`: every route answers
   * 404, the cron and the jobs do nothing and nothing is posted to the
   * provider. `admins`: only projects owned by an instance admin, seen by
   * instance admins. `everyone`: all projects. A missing or invalid value
   * means off.
   */
  "aiVisibility.access": {
    schema: z.enum(AI_VISIBILITY_ACCESS_TIERS),
    default: "off",
  },
  /**
   * The AI searches that are asked (ADR-015). One that is switched off is not
   * posted and not priced; its stored results stay readable.
   */
  "aiVisibility.engines": {
    schema: z
      .array(z.enum(AI_VISIBILITY_ENGINE_KEYS))
      .min(1)
      .refine((keys) => new Set(keys).size === keys.length, {
        message: "Each AI search may be named once",
      }),
    default: ALL_AI_ENGINES,
  },
} as const;

export type InstanceSettingKey = keyof typeof INSTANCE_SETTINGS;

export type InstanceSettingValue<K extends InstanceSettingKey> = z.infer<
  (typeof INSTANCE_SETTINGS)[K]["schema"]
>;

export type InstanceSettingValues = {
  [K in InstanceSettingKey]: InstanceSettingValue<K>;
};

export const INSTANCE_SETTING_KEYS = Object.keys(
  INSTANCE_SETTINGS,
) as InstanceSettingKey[];

export function isInstanceSettingKey(
  value: string,
): value is InstanceSettingKey {
  return Object.hasOwn(INSTANCE_SETTINGS, value);
}

/**
 * Body of `PATCH /api/admin/settings`: any subset of the keys, no unknown key.
 * `null` is a value for the limit keys ("no limit"), not "unset".
 */
export const InstanceSettingsPatchSchema = z
  .strictObject(
    Object.fromEntries(
      INSTANCE_SETTING_KEYS.map((key) => [
        key,
        INSTANCE_SETTINGS[key].schema.optional(),
      ]),
    ) as {
      [K in InstanceSettingKey]: z.ZodOptional<
        (typeof INSTANCE_SETTINGS)[K]["schema"]
      >;
    },
  )
  .refine((patch) => Object.keys(patch).length > 0, {
    message: "At least one setting is required",
  });

export type InstanceSettingsPatch = z.infer<typeof InstanceSettingsPatchSchema>;

/** The three keys that limit spending. */
export const SPEND_LIMIT_KEYS = [
  "spend.instanceDailyUsd",
  "spend.instanceMonthlyUsd",
  "spend.projectMonthlyDefaultUsd",
] as const satisfies readonly InstanceSettingKey[];
