export type GroupMemberSortKey =
  "name" | "clicks" | "impressions" | "ctr" | "position" | "change";
export type GroupMemberSort = { key: GroupMemberSortKey; dir: "asc" | "desc" };

type Sortable = {
  name: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change?: number | null;
};

/** Where a column starts: names and positions best first, counts biggest first. */
const firstDir = (key: GroupMemberSortKey): "asc" | "desc" =>
  key === "name" || key === "position" ? "asc" : "desc";

/** The state after a click on a header; a second click on the same column flips it. */
export function nextGroupMemberSort(
  current: GroupMemberSort,
  key: GroupMemberSortKey,
): GroupMemberSort {
  if (current.key === key) {
    return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  }
  return { key, dir: firstDir(key) };
}

/** A copy in the chosen order. Missing values go last either way; ties keep the incoming order. */
export function sortGroupMembers<T extends Sortable>(
  rows: readonly T[],
  sort: GroupMemberSort,
): T[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const left = a.row[sort.key] ?? null;
      const right = b.row[sort.key] ?? null;
      if (left === null || right === null) {
        if (left === right) return a.index - b.index;
        return left === null ? 1 : -1;
      }
      const order =
        typeof left === "string" && typeof right === "string"
          ? left.localeCompare(right, "de-DE", { sensitivity: "base" })
          : Number(left) - Number(right);
      return order === 0 ? a.index - b.index : order * sign;
    })
    .map(({ row }) => row);
}
