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
      name: "Everywhere",
      metrics: [level("followers", "Followers", FOLLOWERS, everywhere)],
    },
    {
      name: "LinkedIn",
      metrics: [
        level("linkedin-followers", "Followers", FOLLOWERS, linkedin.numbers.followers),
        onLinkedIn("impressions", "Times your posts were seen", ["time", "times"]),
        onLinkedIn("reactions", "Reactions", ["reaction", "reactions"]),
        onLinkedIn("comments", "Comments", ["comment", "comments"]),
        onLinkedIn("reposts", "Reposts", ["repost", "reposts"]),
      ],
    },
    {
      name: "X",
      metrics: [
        level("x-followers", "Followers", FOLLOWERS, x.numbers.followers),
        onX("impressions", "Times your posts were seen", ["time", "times"]),
        onX("reactions", "Likes", ["like", "likes"]),
        onX("comments", "Replies", ["reply", "replies"]),
        onX("reposts", "Reposts", ["repost", "reposts"]),
      ],
    },
    {
      name: "GitHub and email",
      metrics: [
        level("github-followers", "GitHub followers", FOLLOWERS, github.numbers.followers),
        level("stars", "Stars on your repositories", ["star", "stars"], together(starsByRepo)),
        level("email", "Email signups", ["signup", "signups"], email.numbers.subscribers),
      ],
    },
  ];
  return { days, groups, events };
}
