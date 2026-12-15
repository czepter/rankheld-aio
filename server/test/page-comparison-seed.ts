import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";

export const OWN_ROOT = "https://meine-seite.example";

type SerpItem = { rank: number; url: string; domain: string; title: string };

export const serpItem = (rank: number, host: string, path = "/"): SerpItem => ({
  rank,
  url: `https://${host}${path}`,
  domain: host,
  title: `Titel ${rank}`,
});

/** A user with a project, one tracked keyword and optionally one stored SERP day. */
export async function seedKeyword(
  input: {
    items?: SerpItem[];
    featureItems?: unknown[];
    features?: string[];
    date?: string;
    keyword?: string;
    targetPageUrl?: string | null;
    device?: string;
  } = {},
) {
  const user = await makeUser();
  const project = await makeProject({ userId: user.id, rootUrl: OWN_ROOT });
  const keyword = input.keyword ?? "hochzeitsfotograf jena";
  const unit = await makeSerpKeyword({
    keyword,
    normalizedKeyword: keyword,
    device: input.device,
  });
  const tracked = await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword,
    normalizedKeyword: keyword,
    targetPageUrl: input.targetPageUrl ?? null,
  });
  if (input.items) {
    await makeSerpRanking({
      serpKeywordId: unit.id,
      date: input.date ?? "2026-07-14",
      items: input.items,
      featureItems: input.featureItems,
      features: input.features,
    });
  }
  return { user, project, unit, tracked };
}
