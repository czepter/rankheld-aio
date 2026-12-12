import { componentLogger } from "#server/infra/logger";
import * as answerRepo from "#server/repositories/research-search-answer.repo";

const log = componentLogger("searchAnswers");

/**
 * Most stored answers one search keeps readable. A search collects a link for
 * every table page and every seed it ever loaded; without a ceiling one entry
 * of the history could hold payloads without end. Beyond it the links written
 * longest ago go first, and their answers expire like any other.
 */
export const MAX_ANSWERS_PER_SEARCH = 60;

/**
 * Keeps the answers a search was served or fetched under it readable after
 * their lifetime (RANKH-49b). `answerKeys` are the `answerKey`s of the calls
 * or reads; null means nothing was stored. Never fails the request: a link
 * that cannot be written is logged, and the answer then expires as before.
 */
export async function linkSearchAnswers(
  projectId: number,
  searchId: number,
  answerKeys: readonly (string | null)[],
): Promise<void> {
  const keys = [...new Set(answerKeys)].filter((key) => key !== null);
  if (keys.length === 0) return;
  try {
    await answerRepo.link(projectId, searchId, keys);
    await answerRepo.trimToNewest(searchId, MAX_ANSWERS_PER_SEARCH);
  } catch (error) {
    log.warn(
      { err: error, searchId },
      "could not keep the answers of a search",
    );
  }
}
