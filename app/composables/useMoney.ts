/**
 * Money and units in the reader's language.
 *
 * `amount(usd, units)` is the one to use for a value that may be hidden: the
 * dollar amount when there is one, else "40 Einheiten", else `null`.
 * `row(...)` builds a line of `AppPaidActionConfirm` the same way, with the
 * unit word set small behind the number.
 */
import {
  formatUnitCount,
  formatUsd,
  formatUsdMax,
} from "~~/shared/utils/money";

export type AmountOptions = {
  /** The value is a ceiling ("höchstens"). */
  max?: boolean;
  /** Text before the value, e.g. "etwa". */
  prefix?: string;
};

export type CostRow = {
  label: string;
  value: string;
  /** Muted text behind the value. */
  note?: string;
};

export function useMoney() {
  const { t, locale } = useI18n();

  const usd = (value: number | null | undefined) =>
    formatUsd(value, locale.value);
  const usdMax = (value: number | null | undefined) =>
    formatUsdMax(value, locale.value);
  const count = (value: number | null | undefined) =>
    formatUnitCount(value, locale.value);
  const unitWord = (value: number) => t("cost.unitWord", value);
  const units = (value: number | null | undefined) =>
    value === null || value === undefined
      ? null
      : `${count(value)} ${unitWord(value)}`;

  const withPrefix = (value: string, prefix?: string) =>
    prefix ? `${prefix} ${value}` : value;

  function amount(
    value: number | null | undefined,
    unitCount: number | null | undefined,
    options: AmountOptions = {},
  ): string | null {
    const money = options.max ? usdMax(value) : usd(value);
    const shown = money ?? units(unitCount);
    return shown === null ? null : withPrefix(shown, options.prefix);
  }

  function row(
    label: string,
    value: number | null | undefined,
    unitCount: number | null | undefined,
    options: AmountOptions = {},
  ): CostRow {
    const money = options.max ? usdMax(value) : usd(value);
    if (money !== null)
      return { label, value: withPrefix(money, options.prefix) };
    if (unitCount === null || unitCount === undefined) {
      return { label, value: "" };
    }
    return {
      label,
      value: withPrefix(count(unitCount)!, options.prefix),
      note: unitWord(unitCount),
    };
  }

  return { usd, usdMax, count, units, amount, row };
}
