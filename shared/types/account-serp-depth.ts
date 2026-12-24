export type AccountSerpDepth = {
  /** The account's own value; null: the instance value applies. */
  serpDepth: number | null;
  instanceSerpDepth: number;
  effectiveSerpDepth: number;
};
