/** One request start per second and host, shared through Redis. */

import { setTimeout as delay } from "node:timers/promises";

import { getRedis } from "#server/infra/redis";

import {
  REQUEST_INTERVAL_MS,
  RETRY_AFTER_DEFAULT_MS,
  RETRY_AFTER_MAX_MS,
} from "./limits";

export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;
export type WaitForSlot = (host: string, signal: AbortSignal) => Promise<void>;

export const sleep: Sleep = async (ms, signal) => {
  await delay(ms, undefined, { signal });
};

export const waitForSlot: WaitForSlot = async (host, signal) => {
  const key = `audit:rate:${host}`;
  for (;;) {
    signal.throwIfAborted();
    const taken = await getRedis().set(
      key,
      "1",
      "PX",
      REQUEST_INTERVAL_MS,
      "NX",
    );
    if (taken) return;
    const left = await getRedis().pttl(key);
    await sleep(Math.max(left, 20), signal);
  }
};

/** `Retry-After` in seconds or as a date, bounded. */
export function retryAfterMs(headers: Headers, now: number): number {
  const value = headers.get("retry-after")?.trim() ?? "";
  const wait = /^\d+$/.test(value)
    ? Number(value) * 1_000
    : Date.parse(value) - now;
  return Number.isFinite(wait)
    ? Math.min(Math.max(wait, 0), RETRY_AFTER_MAX_MS)
    : RETRY_AFTER_DEFAULT_MS;
}
