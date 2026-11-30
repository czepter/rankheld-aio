/*
 * The stored type of a note (`performance_annotations.kind`). The interface
 * only reads it.
 */
const NOTE_KIND_LABELS: Record<string, string> = {
  note: "Notiz",
  measure: "Maßnahme",
  incident: "Vorfall",
  experiment: "Experiment",
};

/** A stored value without a label is shown as it is. */
export const noteKindLabel = (kind: string) =>
  Object.hasOwn(NOTE_KIND_LABELS, kind) ? NOTE_KIND_LABELS[kind]! : kind;
