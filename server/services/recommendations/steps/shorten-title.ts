import { findingStep } from "./audit-finding-step";

/** Finding `title-too-long` on the URL in the latest completed run. */
export const shortenTitle = findingStep({
  key: "shorten-title",
  checks: ["title-too-long"],
  params: (audit) => ({ length: audit.titleLength ?? 0 }),
});
