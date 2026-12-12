/**
 * The market of a research request, for every research feature (keyword
 * research, domain research, competitor discovery, backlinks): a country, or a
 * region or city inside one, plus the country the research data comes from and
 * how well the provider covers it.
 *
 * The logic lives with keyword research (`keyword-research-input.ts`), which
 * owns it; this file is the seam the other features import, so they do not
 * depend on keyword research by name.
 */
export { resolveMarket, type ResolvedMarket } from "./keyword-research-input";
