/** How the website is growing: who comes, what they read, and whether they answer or pass it on. */
import type { Context } from "@netlify/functions";
import { isShare } from "../../../src/lib/sharing.ts";
import { type Days, openGrowth } from "../growth/growth.ts";
import { openBlog, type PublishedPost } from "../posts/posts.ts";
import { summarize } from "../stats/report.ts";
import { openStats, sum, type Totals } from "../stats/stats.ts";
import { openGuestbook } from "../visitors/guestbook.ts";
import { openReplies, type RepliesThatDay } from "../visitors/replies.ts";
import { countOf, daysFor, type Metric, type Progress } from "./progress.ts";

type Page = Totals["pages"][string];

const sharesOf = ({ clicks }: Page) =>
  sum(Object.entries(clicks).map(([name, count]) => (isShare(name) ? count : 0)));

/** Everything on the website's page of numbers. Only I see how it does in Google. */
export async function describeWebsite(context: Context, asked: number, isMine: boolean) {
  const days = daysFor(asked);
  const [daily, replies, noteDays, posts, sources] = await Promise.all([
    openStats(context).read(days.length),
    openReplies(context).countByDay(),
    openGuestbook(context).listDays(),
    openBlog(context).list(),
    isMine ? openGrowth(context).readSources() : null,
  ]);
  const recent = daily.slice(-asked);
  const earlier = daily.slice(-2 * asked, -asked);
  const firstDay = (has: (totals: Totals) => boolean) =>
    daily.find(({ totals }) => has(totals))?.day;
  const peopleFrom = firstDay(({ pages }) => Object.keys(pages).length > 0);
  const agentsFrom = firstDay(({ agents }) => Object.keys(agents).length > 0);

  const count = (
    id: string,
    name: string,
    unit: Metric["unit"],
    numbers: Days,
    from: string | undefined,
  ) => countOf({ id, name, unit }, days, numbers, from ? { from, to: days.at(-1) } : {});
  const byDay = (value: (totals: Totals) => number): Days =>
    peopleFrom || agentsFrom
      ? Object.fromEntries(daily.map(({ day, totals }) => [day, value(totals)]))
      : {};
  const perPage = (value: (page: Page) => number) =>
    peopleFrom ? byDay(({ pages }) => sum(Object.values(pages).map(value))) : {};
  const repliesBy = (who: "people" | "agents"): Days => {
    const numbers: Days = {};
    for (const { day, [who]: count } of replies) numbers[day] = (numbers[day] ?? 0) + count;
    return numbers;
  };
  const notes: Days = {};
  for (const day of noteDays) notes[day] = (notes[day] ?? 0) + 1;

  const search = sources?.search.numbers;
  const progress: Progress = {
    days,
    groups: [
      {
        name: "Visitors",
        metrics: [
          count(
            "visits",
            "Visits",
            ["visit", "visits"],
            perPage((page) => page.visits),
            peopleFrom,
          ),
          count(
            "views",
            "Page views",
            ["view", "views"],
            perPage((page) => page.views),
            peopleFrom,
          ),
          ...(search
            ? [
                countOf(
                  { id: "google-shown", name: "Shown in Google", unit: ["time", "times"] },
                  days,
                  search.impressions ?? {},
                ),
                countOf(
                  { id: "google-clicks", name: "Clicks from Google", unit: ["click", "clicks"] },
                  days,
                  search.clicks ?? {},
                ),
              ]
            : []),
        ],
      },
      {
        name: "Readers",
        metrics: [
          count(
            "opened",
            "Posts opened",
            ["post opened", "posts opened"],
            perPage(({ reads }) => reads?.readers ?? 0),
            peopleFrom,
          ),
          count(
            "finished",
            "Read to the end",
            ["post finished", "posts finished"],
            perPage(({ reads }) => reads?.finished ?? 0),
            peopleFrom,
          ),
          count(
            "words",
            "Words read",
            ["word", "words"],
            perPage(({ reads }) => reads?.wordsRead ?? 0),
            peopleFrom,
          ),
        ],
      },
      {
        name: "Replies and shares",
        metrics: [
          count(
            "replies",
            "Replies to posts",
            ["reply", "replies"],
            repliesBy("people"),
            peopleFrom,
          ),
          count("notes", "Guestbook notes", ["note", "notes"], notes, peopleFrom),
          count("shares", "Share buttons used", ["share", "shares"], perPage(sharesOf), peopleFrom),
        ],
      },
      {
        name: "AI agents",
        metrics: [
          count(
            "agents",
            "Requests",
            ["request", "requests"],
            agentsFrom
              ? byDay(({ agents }) =>
                  sum(Object.values(agents).map((used) => sum(Object.values(used)))),
                )
              : {},
            agentsFrom,
          ),
          count(
            "agent-replies",
            "Replies to posts",
            ["reply", "replies"],
            repliesBy("agents"),
            agentsFrom,
          ),
        ],
      },
    ],
    events: posts
      .map(({ title, publishedAt }) => ({
        day: publishedAt.slice(0, 10),
        what: `Published “${title}”`,
      }))
      .filter(({ day }) => day >= days[0])
      .sort((a, b) => a.day.localeCompare(b.day)),
  };

  const summary = await summarize(context, asked, recent);
  const addressOf = addressesOf(posts);
  const repliesFor = countReplies(replies, recent[0].day);
  // Today isn't over, so a page is only compared once every day before it was counted.
  const wasCounted = peopleFrom !== undefined && earlier[0]?.day >= peopleFrom;
  return {
    ...summary,
    pages: summary.pages.map((page) => ({
      ...page,
      viewsBefore: wasCounted
        ? sum(earlier.map(({ totals }) => totals.pages[page.path]?.views ?? 0))
        : null,
      shares: sum(
        recent.map(({ totals }) => {
          const counted = totals.pages[page.path];
          return counted ? sharesOf(counted) : 0;
        }),
      ),
      replies: sum(
        [...repliesFor].map(([post, count]) =>
          (addressOf.get(post) ?? `/blog/${post}/`) === page.path ? count : 0,
        ),
      ),
    })),
    progress,
  };
}
export type Website = Awaited<ReturnType<typeof describeWebsite>>;

/** Where each post is now, by the address that its replies are kept under. */
const addressesOf = (posts: PublishedPost[]) =>
  new Map(posts.map(({ slug, firstSlug }) => [firstSlug ?? slug, `/blog/${slug}/`]));

/** How many replies people wrote under each post. */
function countReplies(replies: RepliesThatDay[], since: string) {
  const counts = new Map<string, number>();
  for (const { post, day, people } of replies) {
    if (day >= since) counts.set(post, (counts.get(post) ?? 0) + people);
  }
  return counts;
}
