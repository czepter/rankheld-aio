import {
  RETIRED_STEP_KEYS,
  type RecommendationNextCheck,
  type RecommendationSource,
  type RecommendationStepKey,
} from "~~/shared/types/recommendations";

import type { StepEvaluation } from "./types";

export type StoredStep = {
  key: RecommendationStepKey;
  source: RecommendationSource;
  status: "open" | "done";
  params: Record<string, string | number>;
  suggestions: string[];
  nextCheck: RecommendationNextCheck | null;
  doneAt: string | null;
  /** ISO date the step first appeared on the card; stored steps only. */
  firstSeenDate?: string;
};

export type StepWrite = StoredStep;

/** One step definition judged for one page; `result` null: cannot judge. */
export type JudgedStep = {
  key: RecommendationStepKey;
  source: RecommendationSource;
  result: StepEvaluation | null;
};

export type PlanInput<Candidate> = {
  existingOpen: ReadonlyArray<{
    id: number;
    pageUrl: string;
    steps: readonly StoredStep[];
  }>;
  candidates: ReadonlyArray<{
    pageUrl: string;
    candidate: Candidate;
    judged: readonly JudgedStep[];
  }>;
  /**
   * Cards that may be open at once. Only new cards are held back by it: an
   * existing card whose page is still a candidate always stays.
   */
  maxOpenCards?: number;
  /** ISO date of the run; dates the closing of a retired step. */
  today?: string;
};

export type CardOutcome = { state: "open" | "done"; doneAt: string | null };

export type PlanEntry<Candidate> =
  | {
      kind: "insert";
      pageUrl: string;
      candidate: Candidate;
      steps: StepWrite[];
      outcome: CardOutcome;
    }
  | {
      kind: "update";
      id: number;
      pageUrl: string;
      /** Null when the page is no longer a candidate: the card keeps its columns. */
      candidate: Candidate | null;
      steps: StepWrite[];
      outcome: CardOutcome;
    }
  | { kind: "delete"; id: number; pageUrl: string };

const latest = (dates: ReadonlyArray<string | null>): string | null =>
  dates.reduce<string | null>(
    (best, date) => (date && (!best || date > best) ? date : best),
    null,
  );

const toWrite = (
  judged: JudgedStep,
  status: "open" | "done",
  doneAt: string | null,
  previous?: StoredStep,
): StepWrite => ({
  key: judged.key,
  source: judged.source,
  status,
  params: judged.result?.params ?? previous?.params ?? {},
  suggestions: judged.result?.suggestions ?? previous?.suggestions ?? [],
  nextCheck:
    status === "done"
      ? null
      : (judged.result?.nextCheck ?? previous?.nextCheck ?? null),
  doneAt,
});

/** A step cannot be done before it existed on the card. */
const clampDoneAt = (evidenceDate: string, firstSeenDate?: string): string =>
  firstSeenDate && evidenceDate < firstSeenDate ? firstSeenDate : evidenceDate;

/** An open step of a retired key, done as of `today`; otherwise `null`. */
function closeRetired(step: StoredStep, today?: string): StepWrite | null {
  if (step.status !== "open" || !RETIRED_STEP_KEYS.includes(step.key)) {
    return null;
  }
  const doneAt = today ?? step.firstSeenDate ?? null;
  if (!doneAt) return null;
  return { ...step, status: "done", nextCheck: null, doneAt };
}

/** A card is done when it has steps and every one is done. */
function outcomeOf(steps: readonly StepWrite[]): CardOutcome {
  if (steps.length > 0 && steps.every((step) => step.status === "done")) {
    return { state: "done", doneAt: latest(steps.map((step) => step.doneAt)) };
  }

  return { state: "open", doneAt: null };
}

/**
 * Decides what happens to every card and step of a project, from the stored
 * open cards and this run's candidates and step judgements. Pure: the job
 * loads the facts and applies the plan.
 *
 * - a step that applies and is not on the card is added open;
 * - an open step that no longer applies (when it could be judged) becomes
 *   done, dated by the data that showed it;
 * - a done step that applies again reopens;
 * - a card whose steps are all done leaves "Chancen" as done;
 * - an open card whose page is no longer a candidate is deleted when no step
 *   is done, and otherwise moved to done.
 *
 * - a new card is only inserted when at least one step applies, and only
 *   while the open cards are under `maxOpenCards`;
 * - a step is never dated before the day it first appeared on the card.
 *
 * A page that qualifies again after its card went done gets a new open card,
 * because only open cards are looked at here.
 */
export function planCards<Candidate>(
  input: PlanInput<Candidate>,
): PlanEntry<Candidate>[] {
  const existingByUrl = new Map(
    input.existingOpen.map((card) => [card.pageUrl, card]),
  );
  const entries: PlanEntry<Candidate>[] = [];
  const candidateUrls = new Set(input.candidates.map((entry) => entry.pageUrl));
  const staying = input.existingOpen.filter((card) =>
    candidateUrls.has(card.pageUrl),
  ).length;
  let newSlots = Math.max(
    0,
    (input.maxOpenCards ?? Number.POSITIVE_INFINITY) - staying,
  );

  for (const { pageUrl, candidate, judged } of input.candidates) {
    const existing = existingByUrl.get(pageUrl);

    if (!existing) {
      const steps = judged
        .filter((step) => step.result?.applies)
        .map((step) => toWrite(step, "open", null));
      // Nothing to do on the page (for instance after its card finished).
      if (steps.length === 0 || newSlots === 0) continue;
      newSlots -= 1;
      entries.push({
        kind: "insert",
        pageUrl,
        candidate,
        steps,
        outcome: outcomeOf(steps),
      });
      continue;
    }

    const stored = new Map(existing.steps.map((step) => [step.key, step]));
    const steps: StepWrite[] = [];

    for (const step of judged) {
      const previous = stored.get(step.key);
      stored.delete(step.key);

      if (!previous) {
        if (step.result?.applies) steps.push(toWrite(step, "open", null));
        continue;
      }

      if (!step.result) {
        steps.push({ ...previous });
      } else if (step.result.applies) {
        steps.push(toWrite(step, "open", null, previous));
      } else if (previous.status === "open") {
        steps.push(
          toWrite(
            step,
            "done",
            clampDoneAt(step.result.evidenceDate, previous.firstSeenDate),
            previous,
          ),
        );
      } else {
        steps.push({ ...previous });
      }
    }

    // Steps of a definition that no longer exists stay as they were, except a
    // retired one that is still open: nothing can ever tick it, and it would
    // keep the card open for good. It is closed, not deleted.
    for (const leftover of stored.values()) {
      steps.push(closeRetired(leftover, input.today) ?? { ...leftover });
    }

    entries.push({
      kind: "update",
      id: existing.id,
      pageUrl,
      candidate,
      steps,
      outcome: outcomeOf(steps),
    });
  }

  for (const card of input.existingOpen) {
    if (candidateUrls.has(card.pageUrl)) continue;

    const done = card.steps.filter((step) => step.status === "done");
    if (done.length === 0) {
      entries.push({ kind: "delete", id: card.id, pageUrl: card.pageUrl });
      continue;
    }

    entries.push({
      kind: "update",
      id: card.id,
      pageUrl: card.pageUrl,
      candidate: null,
      steps: card.steps.map((step) => ({ ...step })),
      outcome: {
        state: "done",
        doneAt: latest(done.map((step) => step.doneAt)),
      },
    });
  }

  return entries;
}
