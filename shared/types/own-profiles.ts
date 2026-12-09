/** How often a saved profile shows up in the project's latest SERPs. */
export type OwnProfileStat = {
  url: string;
  /** Active tracked keywords whose latest SERP has an organic result on the profile. */
  serpCount: number;
  /** Best organic rank among those results, null when serpCount is 0. */
  bestRank: number | null;
};

/** A platform profile found in the SERPs that looks like the project's own. */
export type OwnProfileSuggestion = {
  /** Normalised profile address, ready to be saved. */
  url: string;
  /** Platform name: Instagram, Pinterest, … */
  label: string;
  serpCount: number;
  bestRank: number;
  matchedIn: "title" | "address";
  /** The brand text as a reader sees it: a piece of the title or the handle. */
  matchedText: string;
};

export type OwnProfilesResponse = {
  urls: string[];
  stats: OwnProfileStat[];
  suggestions: OwnProfileSuggestion[];
};
