/** How my own following is growing, in every place I have one. */
import type { Days, Source, SourceName } from "../growth/growth.ts";
import { countOf, daysFor, gainsIn, levelOf, together } from "./progress.ts";
import type { Group, Metric, Progress } from "./progress.ts";

const FOLLOWERS: Metric["unit"] = ["follower", "followers"];

export function describeFollowing(
  asked: number,
  sources: Record<SourceName, Source>,
  events: Progress["events"],
): Progress {
  const days = daysFor(asked);
  const { linkedin, x, github, email } = sources;
  const starsByRepo = Object.entries(github.numbers)
    .filter(([what]) => what.endsWith("/stars"))
    .map(([, numbers]) => numbers);

  const level = (id: string, name: string, unit: Metric["unit"], numbers: Days = {}) =>
    levelOf({ id, name, unit }, days, numbers);
  // LinkedIn's export can leave out days, and so can I.
  const onLinkedIn = (what: string, name: string, unit: Metric["unit"]) =>
    countOf({ id: `linkedin-${what}`, name, unit }, days, linkedin.numbers[what] ?? {}, {
      isPatchy: true,
    });
  const onX = (what: string, name: string, unit: Metric["unit"]) =>
    countOf({ id: `x-${what}`, name, unit }, days, gainsIn(x.numbers[`${what} so far`] ?? {}), {
      isPatchy: true,
    });

  const everywhere = together([
    ...[linkedin, x, github].map(({ numbers }) => numbers.followers ?? {}),
    email.numbers.subscribers ?? {},
  ]);
  const groups: Group[] = [
    {
      name: "Audience",
      metrics: [
        {
          ...level("followers", "All followers", FOLLOWERS, everywhere),
          note: "Someone who follows in two places counts twice.",
        },
        level("linkedin-followers", "LinkedIn followers", FOLLOWERS, linkedin.numbers.followers),
        level("x-followers", "X followers", FOLLOWERS, x.numbers.followers),
        level("github-followers", "GitHub followers", FOLLOWERS, github.numbers.followers),
        level("email", "Email signups", ["signup", "signups"], email.numbers.subscribers),
        level("stars", "GitHub stars", ["star", "stars"], together(starsByRepo)),
      ],
    },
    {
      name: "LinkedIn",
      metrics: [
        onLinkedIn("impressions", "Post views", ["view", "views"]),
        onLinkedIn("reactions", "Reactions", ["reaction", "reactions"]),
        onLinkedIn("comments", "Comments", ["comment", "comments"]),
        onLinkedIn("reposts", "Reposts", ["repost", "reposts"]),
      ],
    },
    {
      name: "X",
      metrics: [
        onX("impressions", "Post views", ["view", "views"]),
        onX("reactions", "Likes", ["like", "likes"]),
        onX("comments", "Replies", ["reply", "replies"]),
        onX("reposts", "Reposts", ["repost", "reposts"]),
      ],
    },
  ];
  return { days, groups, events };
}
