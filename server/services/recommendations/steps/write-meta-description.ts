import { findingStep } from "./audit-finding-step";

/** The meta description is missing or too short. */
export const writeMetaDescription = findingStep({
  key: "write-meta-description",
  checks: ["missing-meta-description", "meta-description-too-short"],
  params: (_audit, hit) => ({
    reason: hit === "missing-meta-description" ? "missing" : "too-short",
  }),
});
