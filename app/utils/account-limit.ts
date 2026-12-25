import type { AccountCapReason } from "~~/shared/utils/account-tracking";
import { formatUtcDay } from "~~/shared/utils/money";

/**
 * What the owner's monthly cap stops, and from when it runs again. A cap too
 * small for any task reads like every other limit that is too low, and its
 * reader is pointed to whoever may change it (`help`).
 *
 * A cap that is reached and never ends by waiting is the same: pausing keywords
 * frees nothing, because only what was spent counts. Its title stays "used up",
 * the way out is `help`. The advice to pause stays with a cap that is merely
 * planned full (`reached: false`), where it really frees budget.
 */
export function accountLimitText(
  notice: { reached: boolean; resumesOn: string | null; tooSmall?: boolean },
  t: (key: string, named: Record<string, unknown>) => string,
  locale: string,
): { title: string; text: string; help: boolean } {
  if (notice.tooSmall) {
    return { title: t("cost.limit.tooSmallTitle", {}), text: "", help: true };
  }
  const date = notice.resumesOn ? formatUtcDay(notice.resumesOn, locale) : null;
  if (notice.reached && !date) {
    return {
      title: t("cost.limit.accountReachedTitle", {}),
      text: "",
      help: true,
    };
  }
  const resume = date
    ? t(
        notice.reached
          ? "cost.limit.accountReachedFrom"
          : "cost.limit.accountFrom",
        { date },
      )
    : t("cost.limit.accountHelp", {});
  return {
    title: t(
      notice.reached
        ? "cost.limit.accountReachedTitle"
        : "cost.limit.accountTitle",
      {},
    ),
    text: notice.reached
      ? resume
      : `${t("cost.limit.accountPlanned", {})} ${resume}`,
    help: false,
  };
}

/**
 * The account cost page's one reason for its cap, for the line above the table
 * and the notice under it alike (RANKH-133 11b). `title` and `text` are
 * `accountLimitText`'s, `sentence` both together.
 */
export function accountCapText(
  reason: AccountCapReason,
  t: (key: string, named: Record<string, unknown>) => string,
  locale: string,
): { title: string; text: string; help: boolean; sentence: string } {
  const shown = accountLimitText(
    {
      reached: reason.kind !== "planned",
      resumesOn: reason.resumesOn,
      tooSmall: reason.kind === "tooSmall",
    },
    t,
    locale,
  );
  return {
    ...shown,
    sentence: [shown.title, shown.text].filter(Boolean).join(" "),
  };
}
