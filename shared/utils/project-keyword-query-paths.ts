export type ProjectKeywordQueryPathRow = {
  id: string;
  query: string;
};

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const FNV_MASK = 0xffffffffffffffffn;

function fnv1a64(value: string) {
  const bytes = new TextEncoder().encode(value);
  let hash = FNV_OFFSET_BASIS;

  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & FNV_MASK;
  }

  return hash.toString(16).padStart(16, "0");
}

export function projectKeywordQueryId(projectId: string, query: string) {
  return fnv1a64(`${projectId}:${query}`);
}

export function projectKeywordQueryPath(
  projectId: string,
  keywordQuery: ProjectKeywordQueryPathRow,
) {
  if (!keywordQuery.id) {
    throw new Error(
      "Keyword query CUID is required to build a project keyword query path.",
    );
  }

  return `/project/${projectId}/keywords/${encodeURIComponent(keywordQuery.id)}`;
}
