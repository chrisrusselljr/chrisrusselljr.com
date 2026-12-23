/** How the growth page writes its numbers. */
export const number = (value: number) => value.toLocaleString();
export const several = (one: string, many: string) => (count: number) =>
  `${number(count)} ${count === 1 ? one : many}`;
export const plus = (value: number) => (value > 0 ? `+${number(value)}` : number(value));
