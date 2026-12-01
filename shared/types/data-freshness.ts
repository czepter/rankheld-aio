export type ProjectDataFreshness = {
  /** Newest Search Console data day (`YYYY-MM-DD`), null without data. */
  gscDataThrough: string | null;
  /** False while no Search Console property is attached to the project. */
  gscConnected: boolean;
};
