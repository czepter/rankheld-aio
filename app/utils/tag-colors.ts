/* The eight tag colours (RANKH-47) on design tokens, mapped in this one place. */
const TAG_DOT_CLASSES = [
  "bg-blue",
  "bg-green",
  "bg-orange",
  "bg-blue-2",
  "bg-amber",
  "bg-red",
  "bg-ser-violet",
  "bg-ser-magenta",
] as const;

export const tagDotClass = (color: number): string =>
  TAG_DOT_CLASSES[color - 1] ?? TAG_DOT_CLASSES[0];
