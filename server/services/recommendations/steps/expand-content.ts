import { findingStep } from "./audit-finding-step";

/** Finding `thin-content` on the URL. */
export const expandContent = findingStep({
  key: "expand-content",
  checks: ["thin-content"],
  params: (audit) => ({ words: audit.wordCount ?? 0 }),
});
