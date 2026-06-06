/**
 * Run `fn` over `items` while keeping at most `limit` invocations in flight.
 *
 * Results are returned in input order. Use this to fan out IO-bound work
 * (e.g. several heavy analytical queries) without firing them all at once,
 * which keeps peak database/memory pressure bounded.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const maxInFlight = Math.max(1, Math.floor(limit));
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await fn(items[index]!, index);
    }
  };

  const workerCount = Math.min(maxInFlight, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return results;
}
