/**
 * A metric colour used for text (axis titles, L/R badges). The registry colours
 * are mid-tones chosen for lines: as text, several are hard to read on one of
 * the two themes. Mixing in the foreground darkens them on light and lightens
 * them on dark, and keeps the hue.
 */
export const seriesInk = (color: string) =>
  `color-mix(in srgb, ${color} 60%, var(--fg))`;
