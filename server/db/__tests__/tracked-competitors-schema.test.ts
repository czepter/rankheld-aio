import { describe, expect, it } from "vitest";
import {
  trackedCompetitors,
  trackedCompetitorDeclines,
} from "../schema.postgres";

describe("tracked competitors schema", () => {
  it("defines trackedCompetitors with projectId/domain/label", () => {
    expect(trackedCompetitors.projectId).toBeDefined();
    expect(trackedCompetitors.domain).toBeDefined();
    expect(trackedCompetitors.label).toBeDefined();
  });

  it("defines trackedCompetitorDeclines with projectId/domain", () => {
    expect(trackedCompetitorDeclines.projectId).toBeDefined();
    expect(trackedCompetitorDeclines.domain).toBeDefined();
  });
});
