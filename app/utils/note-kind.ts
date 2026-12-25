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

/**
 * A stored value without a label is shown as it is. With `t` the label comes
 * from `noteKind.*` in the page's language; without it, it is German.
 */
export const noteKindLabel = (kind: string, t?: (key: string) => string) =>
  Object.hasOwn(NOTE_KIND_LABELS, kind)
    ? t
      ? t(`noteKind.${kind}`)
      : NOTE_KIND_LABELS[kind]!
    : kind;

/** The filter's "Alle". No stored type is expected to look like this. */
export const ALL_NOTE_KINDS = "__all";

/** "Alle" and the types among the given notes, the labelled ones first. */
export function noteKindOptions(
  notes: ReadonlyArray<{ kind: string }>,
  t?: (key: string) => string,
) {
  const present = new Set(notes.map((note) => note.kind));
  const known = Object.keys(NOTE_KIND_LABELS).filter((kind) =>
    present.has(kind),
  );
  const unknown = [...present].filter((kind) => !known.includes(kind)).sort();

  return [
    { value: ALL_NOTE_KINDS, label: t ? t("noteKind.all") : "Alle" },
    ...[...known, ...unknown].map((kind) => ({
      value: kind,
      label: noteKindLabel(kind, t),
    })),
  ];
}

export const filterNotesByKind = <T extends { kind: string }>(
  notes: readonly T[],
  kind: string,
) =>
  kind === ALL_NOTE_KINDS
    ? [...notes]
    : notes.filter((note) => note.kind === kind);
