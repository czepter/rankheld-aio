export type KeywordTargetStatus = "unset" | "ok" | "mismatch";

export type KeywordTargetPageDto = {
  id: string | null;
  url: string;
};

export type KeywordTargetRankingPage = {
  id?: string | null;
  url: string;
  position: number | null;
  clicks?: number;
  impressions?: number;
};
