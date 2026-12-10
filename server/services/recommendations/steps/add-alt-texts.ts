import { findingStep } from "./audit-finding-step";

/** Finding `images-missing-alt` on the URL. */
export const addAltTexts = findingStep({
  key: "add-alt-texts",
  checks: ["images-missing-alt"],
  params: (audit) => {
    const value = audit.values["images-missing-alt"] ?? {};
    const missing = Number(value.missing);
    const total = Number(value.total);

    return {
      ...(Number.isFinite(missing) ? { missing, count: missing } : {}),
      ...(Number.isFinite(total) ? { total } : {}),
    };
  },
});
