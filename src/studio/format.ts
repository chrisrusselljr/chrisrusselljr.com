/** How the studio writes numbers and days. */
export const number = (value: number) => value.toLocaleString();
export const several = (one: string, many: string) => (count: number) =>
  `${number(count)} ${count === 1 ? one : many}`;
export const plus = (value: number) => (value > 0 ? `+${number(value)}` : number(value));

/** Like "Jul 4". A day is the same day everywhere. */
export const shortDay = (day: string) =>
  new Date(day).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
