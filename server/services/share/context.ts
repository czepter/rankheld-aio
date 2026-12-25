/**
 * What a view builder is given. Everything derives from the link row; nothing
 * comes from the visitor. The ids here are internal and never part of a payload.
 */
import type { SharePeriodDays } from "~~/shared/types/share";

export type ShareViewContext = {
  projectId: number;
  projectCuid: string;
  rootUrl: string;
  /** Host of the root URL without `www.`. */
  domain: string;
  periodDays: SharePeriodDays;
  /** First and last day of the period, `YYYY-MM-DD`, UTC, both included. */
  from: string;
  to: string;
  now: Date;
};

export type ShareViewResult<D> = {
  /** Newest measurement behind the data, ISO; null without any. */
  updatedAt: string | null;
  /** Built field by field: never spread or trimmed from another DTO. */
  data: D;
};
