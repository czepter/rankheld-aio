/* The headline numbers of a SERP keyword group, from its members' latest
   measurements. */
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { avgPosition } from "~~/shared/utils/serp-position";

export function summarizeSerpGroup(
  keywords: ReadonlyArray<Pick<TrackedKeywordDto, "position" | "searchVolume">>,
) {
  const positions = keywords.map((keyword) => keyword.position);
  const average = avgPosition(positions);
  const within = (limit: number) =>
    positions.filter((position) => position !== null && position <= limit)
      .length;
  const volumes = keywords.flatMap((keyword) =>
    keyword.searchVolume === null ? [] : [keyword.searchVolume],
  );

  return {
    count: keywords.length,
    ranking: average.rankedCount,
    avgPosition: average.value,
    top3: within(3),
    top10: within(10),
    /* Null while no member has a known volume: a sum of nothing is not 0. */
    volume: volumes.length
      ? volumes.reduce((sum, volume) => sum + volume, 0)
      : null,
  };
}
