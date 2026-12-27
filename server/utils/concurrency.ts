export type ConcurrencyLimiter = <T>(task: () => Promise<T>) => Promise<T>;

/**
 * Create a FIFO concurrency limiter that keeps at most `limit` async tasks in
 * flight at once. Unlike `mapWithConcurrency` (which takes a fixed array), a
 * limiter can be shared across heterogeneous queries and dynamically enqueued
 * dependent tasks while enforcing a strict peak-in-flight ceiling.
 */
export function createConcurrencyLimiter(limit: number): ConcurrencyLimiter {
  const maxInFlight = Number.isFinite(limit)
    ? Math.max(1, Math.floor(limit))
    : 1;
  let inFlight = 0;
  const queue: Array<() => void> = [];

  const pump = () => {
    while (inFlight < maxInFlight && queue.length > 0) {
      const next = queue.shift()!;
      inFlight += 1;
      next();
    }
  };

  return <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        let promise: Promise<T>;
        try {
          promise = Promise.resolve(task());
        } catch (error) {
          inFlight -= 1;
          pump();
          reject(error);
          return;
        }
        promise.then(
          (value) => {
            inFlight -= 1;
            pump();
            resolve(value);
          },
          (error) => {
            inFlight -= 1;
            pump();
            reject(error);
          },
        );
      });
      pump();
    });
}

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
