import type { StepDefinition } from "../types";

import { addAltTexts } from "./add-alt-texts";
import { cwvStep } from "./cwv-step";
import { expandContent } from "./expand-content";
import { moreInternalLinks } from "./more-internal-links";
import { queryInTitle } from "./query-in-title";
import { shortenTitle } from "./shorten-title";
import { trackTopQuery } from "./track-top-query";
import { writeMetaDescription } from "./write-meta-description";

/** Display order of a card's steps. */
export const STEP_DEFINITIONS: readonly StepDefinition[] = [
  trackTopQuery,
  queryInTitle,
  shortenTitle,
  writeMetaDescription,
  moreInternalLinks,
  expandContent,
  addAltTexts,
  cwvStep("fix-lcp", "lcp"),
  cwvStep("fix-inp", "inp"),
  cwvStep("fix-cls", "cls"),
];

export { queryTokens } from "./tokens";
