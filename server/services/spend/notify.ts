import { sendEmail } from "#server/emails/send";
import {
  spendLimitSubject,
  type SpendLimitProps,
} from "#server/emails/templates/spendLimit";
import { componentLogger } from "#server/infra/logger";
import * as projectRepo from "#server/repositories/project.repo";
import * as userRepo from "#server/repositories/user.repo";
import {
  releaseNotification,
  reserveNotification,
} from "#server/services/events/notification-dedupe";

import { appLink } from "~~/shared/utils/oauth-locale";
import {
  loadCommitted,
  loadSpendSettings,
  resolveProjectLimits,
  spendPeriods,
} from "./limits";

import type { EmailLocale } from "#server/emails/i18n";
import type { SpendScope } from "./errors";

const log = componentLogger("spendNotify");

const DAY_KEY_TTL_SECONDS = 2 * 24 * 60 * 60;
const MONTH_KEY_TTL_SECONDS = 40 * 24 * 60 * 60;
const THRESHOLDS = [100, 80] as const;

type Scope = SpendLimitProps["scope"];

type Candidate = {
  scope: Scope;
  /** `instance` or the project id; part of the dedupe key. */
  id: string;
  period: string;
  ttlSeconds: number;
  limitUsd: number;
  usedUsd: number;
  projectId: number | null;
};

/**
 * Reserve-then-send like every mail here. A Redis outage sends rather than
 * stays silent: a duplicate mail is better than an unnoticed limit.
 */
async function reserveKey(key: string, ttlSeconds: number): Promise<boolean> {
  try {
    return await reserveNotification(key, ttlSeconds);
  } catch (error) {
    log.warn({ err: error }, "spend notification dedupe unavailable; sending");
    return true;
  }
}

async function buildCandidates(
  projectId: number | null,
  now: Date,
): Promise<Candidate[]> {
  const settings = await loadSpendSettings();
  const { day, monthStart } = spendPeriods(now);
  const month = monthStart.slice(0, 7);
  const involved = projectId === null ? [] : [projectId];
  const limits = await resolveProjectLimits(
    involved,
    settings.projectMonthlyDefaultUsd,
  );
  const projectLimit =
    projectId === null ? null : (limits.get(projectId)?.limitUsd ?? null);
  const hasInstanceLimit =
    settings.instanceDailyUsd !== null || settings.instanceMonthlyUsd !== null;
  if (projectLimit === null && !hasInstanceLimit) return [];

  const committed = await loadCommitted(involved, now);
  const candidates: Candidate[] = [];
  if (projectId !== null && projectLimit !== null) {
    candidates.push({
      scope: "project_month",
      id: String(projectId),
      period: month,
      ttlSeconds: MONTH_KEY_TTL_SECONDS,
      limitUsd: projectLimit,
      usedUsd: committed.projectMonth.get(projectId) ?? 0,
      projectId,
    });
  }
  if (settings.instanceDailyUsd !== null) {
    candidates.push({
      scope: "instance_day",
      id: "instance",
      period: day,
      ttlSeconds: DAY_KEY_TTL_SECONDS,
      limitUsd: settings.instanceDailyUsd,
      usedUsd: committed.instanceDay,
      projectId: null,
    });
  }
  if (settings.instanceMonthlyUsd !== null) {
    candidates.push({
      scope: "instance_month",
      id: "instance",
      period: month,
      ttlSeconds: MONTH_KEY_TTL_SECONDS,
      limitUsd: settings.instanceMonthlyUsd,
      usedUsd: committed.instanceMonth,
      projectId: null,
    });
  }
  return candidates;
}

/**
 * Takes the keys of the given thresholds and sends one mail for the highest one
 * that was still free. The lower keys are taken too, so they do not send later.
 */
async function sendOnce(
  candidate: Candidate,
  thresholds: readonly (typeof THRESHOLDS)[number][],
): Promise<void> {
  let sendFor: (typeof THRESHOLDS)[number] | null = null;
  const taken: string[] = [];
  for (const threshold of thresholds) {
    const key = `spend:notify:${candidate.scope}:${candidate.id}:${candidate.period}:${threshold}`;
    if (await reserveKey(key, candidate.ttlSeconds)) {
      taken.push(key);
      if (sendFor === null) sendFor = threshold;
    }
  }
  if (sendFor === null) return;

  try {
    const delivered = await sendToAdmins(candidate, sendFor);
    // Nobody got it: let the next run try again. When at least one admin did,
    // the keys stay, so the others are not mailed a second time.
    if (!delivered) {
      for (const key of taken) await releaseNotification(key).catch(() => {});
    }
  } catch (error) {
    log.error({ err: error, scope: candidate.scope }, "spend mail failed");
    for (const key of taken) await releaseNotification(key).catch(() => {});
  }
}

/**
 * After a settle: compares committed spend with each limit that applies and
 * sends one mail per scope and period to every admin when it crosses 80 % or
 * 100 %. `projectId` is the project that just spent, or null for system work.
 * The dedupe key is `spend:notify:{scope}:{id}:{period}:{threshold}`, so ten
 * more settles in the same period send nothing.
 */
export async function notifyThresholds(
  projectId: number | null,
  now: Date = new Date(),
): Promise<void> {
  for (const candidate of await buildCandidates(projectId, now)) {
    if (candidate.limitUsd <= 0) continue;
    const percent = (candidate.usedUsd / candidate.limitUsd) * 100;
    const crossed = THRESHOLDS.filter((threshold) => percent >= threshold);
    if (crossed.length === 0) continue;
    await sendOnce(candidate, crossed);
  }
}

/**
 * A request or task was refused by `scope`. The guard stops requests before
 * the spend reaches the limit (ad-hoc work at its ceiling, scheduled work when
 * the next task would not fit), so the 100 % figure of `notifyThresholds` is
 * almost never reached. The first refusal of a scope in a period is the
 * moment the limit starts to hold, so it sends the 100 % mail (once per scope
 * and period, sharing the key of the 100 % threshold).
 */
export async function notifyRefusal(
  scope: SpendScope,
  projectId: number | null,
  now: Date = new Date(),
): Promise<void> {
  // No mail for an account cap, here or at 80 %: it is meant to be reached, and
  // an admin sees the usage on the user page. Every refusal path ends here.
  if (scope === "account_month") return;
  const candidate = (await buildCandidates(projectId, now)).find(
    (entry) => entry.scope === scope,
  );
  if (!candidate) return;
  await sendOnce(candidate, [100]);
}

/** Mails every admin. Returns whether at least one mail was sent. */
async function sendToAdmins(
  candidate: Candidate,
  threshold: 80 | 100,
): Promise<boolean> {
  const admins = await userRepo.listAdminRecipients();
  if (admins.length === 0) return true;
  const identity =
    candidate.projectId === null
      ? null
      : (await projectRepo.listIdentityByIds([candidate.projectId]))[0];
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
  const facts: Omit<SpendLimitProps, "link"> = {
    scope: candidate.scope,
    threshold,
    projectName: identity?.name ?? null,
    limitUsd: candidate.limitUsd,
    usedUsd: candidate.usedUsd,
    period: candidate.period,
  };
  let delivered = false;
  for (const admin of admins) {
    const locale: EmailLocale = admin.locale ?? "en";
    const props = {
      ...facts,
      link: appLink(baseUrl, "/admin/settings", locale),
    };
    try {
      await sendEmail({
        template: "SpendLimit",
        to: admin.email,
        locale,
        subject: spendLimitSubject(props, locale),
        props,
      });
      delivered = true;
    } catch (error) {
      // One address failing must not make the others receive the mail again.
      log.error(
        { err: error, scope: candidate.scope },
        "spend mail to one admin failed",
      );
    }
  }
  return delivered;
}
