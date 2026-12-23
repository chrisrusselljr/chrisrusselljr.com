/** Days are written like 2026-12-23, in UTC. */
export const DAY = 24 * 60 * 60 * 1000;

export const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

export const daysAgo = (days: number, from = Date.now()) => dayOf(from - days * DAY);
