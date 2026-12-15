/** Bounds of an audit's options, shared by the server and the start form. */
export const MIN_MAX_PAGES = 10;
export const MAX_MAX_PAGES = 10_000;
export const DEFAULT_MAX_PAGES = 50;
export const MAX_EXCLUDE_PATTERNS = 20;
export const MAX_EXCLUDE_PATTERN_LENGTH = 200;

/** Pages of one audit run that Lighthouse measures, each for mobile and desktop. */
export const MAX_LIGHTHOUSE_PAGES = 10;

/** Past these lengths a search result cuts the title or description off. */
export const TITLE_MAX_LENGTH = 60;
export const DESCRIPTION_MAX_LENGTH = 160;
