/**
 * In-flight promise cache to deduplicate simultaneous identical GET requests.
 * Once a request settles (resolves or rejects), the deduplication entry is released.
 */

const inFlightMap = new Map<string, Promise<any>>();

export async function dedupFetch<T = any>(
  key: string,
  fetcher: () => Promise<T>
): Promise<T> {
  const existing = inFlightMap.get(key);
  if (existing) {
    return existing as Promise<T>;
  }

  const promise = fetcher()
    .finally(() => {
      inFlightMap.delete(key);
    });

  inFlightMap.set(key, promise);
  return promise;
}

export function clearInFlightDeduplication(): void {
  inFlightMap.clear();
}
