/** Does something with every item, a few at a time, and returns the answers in the same order. */
export async function eachOf<T, R>(items: T[], atOnce: number, work: (item: T) => Promise<R>) {
  const results: R[] = Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker));
  return results;
}
