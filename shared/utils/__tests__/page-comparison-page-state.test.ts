import { describe, expect, it } from "vitest";

import { germanT } from "../../../app/test/locale-t";
import type { PageComparisonDto } from "../../types/page-comparison";
import {
  comparisonProblem,
  pageProblem,
  pageProblems,
} from "../page-comparison-page-state";

describe("page problems", () => {
  it("words a blocked page", () => {
    const problem = pageProblem({ status: "blocked", domain: "a.de" })!;
    expect(germanT(problem.key, problem.params)).toBe(
      "a.de hat den Abruf der Seite blockiert.",
    );
  });

  it("words a failed page", () => {
    const problem = pageProblem({ status: "failed", domain: "b.de" })!;
    expect(germanT(problem.key, problem.params)).toBe(
      "b.de konnte nicht gelesen werden.",
    );
  });

  it("has nothing to say about a page that worked", () => {
    expect(pageProblem({ status: "done", domain: "c.de" })).toBeNull();
  });

  it("lists the problem pages in column order", () => {
    const cmp = {
      pages: [
        { slot: 0, status: "done", domain: "o.de", url: "https://o.de/" },
        { slot: 1, status: "blocked", domain: "a.de", url: "https://a.de/" },
        { slot: 2, status: "failed", domain: "b.de", url: "https://b.de/" },
      ],
    } as unknown as PageComparisonDto;
    expect(pageProblems(cmp).map((p) => p.slot)).toEqual([1, 2]);
  });

  it("words a failed analysis only when it failed", () => {
    expect(comparisonProblem({ status: "done" })).toBeNull();
    const problem = comparisonProblem({ status: "failed" })!;
    expect(germanT(problem.key)).toBe("Die Analyse ist fehlgeschlagen.");
  });
});
