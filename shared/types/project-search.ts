/** GET /api/projects/[cuid]/search. Ids are cuids. */
export type ProjectSearchKeyword = {
  id: string;
  keyword: string;
  device: string;
  languageCode: string;
  locationCode: number;
  /** False while the tracking is paused. */
  active: boolean;
};

export type ProjectSearchPage = { id: string; url: string };

export type ProjectSearchResponse = {
  keywords: ProjectSearchKeyword[];
  /** There are more matches than the ones listed. */
  keywordsMore: boolean;
  pages: ProjectSearchPage[];
  pagesMore: boolean;
};

export const PROJECT_SEARCH_MIN_LENGTH = 2;
export const PROJECT_SEARCH_MAX_LENGTH = 100;
