import { describe, expect, it } from "vitest";
import { UNASSIGNED_KEYWORD_QUERY } from "~~/shared/utils/project-unassigned-keyword";
import { englishT, germanT } from "../test/locale-t";
import { driverLabel, queryLabel } from "./query-label";

describe("the server's bucket labels", () => {
  const anonymized = { query: "Anonymisierte Queries", isAnonymized: true };

  it("keeps the German wording", () => {
    expect(driverLabel(germanT, anonymized)).toBe("Anonymisierte Queries");
    expect(queryLabel(germanT, UNASSIGNED_KEYWORD_QUERY)).toBe(
      "Nicht zugeordnet",
    );
  });

  it("shows them in English", () => {
    expect(driverLabel(englishT, anonymized)).toBe("Anonymized queries");
    expect(queryLabel(englishT, UNASSIGNED_KEYWORD_QUERY)).toBe("Unassigned");
  });

  /* A search query is user data, even one that reads like a bucket. */
  it("leaves search queries as they are", () => {
    for (const query of ["hochzeitsfotograf jena", "nicht zugeordnet", ""]) {
      expect(queryLabel(englishT, query)).toBe(query);
    }
    expect(
      driverLabel(englishT, {
        query: "Anonymisierte Queries",
        isAnonymized: false,
      }),
    ).toBe("Anonymisierte Queries");
  });
});
