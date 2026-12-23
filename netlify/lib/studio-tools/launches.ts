/** Tools for launches: plan one, prepare what I'll post at each place, and see how it did. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { OWNER } from "../../../src/config.ts";
import { PLACES } from "../../../src/lib/places.ts";
import { openLaunches, Plan, Preparation, Removal } from "../launches/launches.ts";
import { describeLaunches } from "../launches/report.ts";
import { answer, type Desk } from "./desk.ts";

/** The studio shows these to me alone, so only my own apps get them. */
export function addLaunchTools(server: McpServer, { context, origin, can, did }: Desk) {
  const page = `${origin}/studio/launches/`;

  server.registerTool(
    "get_launches",
    {
      description:
        `See each of ${OWNER}'s launches: the project, the day, a link for each place, what's prepared ` +
        "to post there, and how it did in its first 1, 7 and 30 days. Also gives every place's rules " +
        "and limits, and each project's page, video and pictures. Views are of the project's page, and " +
        "tried is how many of those went on to download or start it. Compare launches by tried for " +
        "every 100 views, over the same span, and only when days equals span for both. Null means " +
        "there's no number, never zero. Small numbers prove little.",
      annotations: { readOnlyHint: true },
    },
    () =>
      answer(async () => ({
        ...(await describeLaunches(context)),
        places: PLACES.map(({ hosts: _hosts, ...place }) => place),
        studioUrl: page,
      })),
  );

  if (!can.includes("draft")) return;
  const launches = openLaunches(context);
  server.registerTool(
    "plan_launch",
    {
      description:
        "Plan a launch of a project, or change one by giving its id. Pick the places where people " +
        "would want it and whose rules it meets, from get_launches. Then use prepare_launch_post for " +
        `each place. This posts nothing: ${OWNER} does that by hand.`,
      inputSchema: {
        id: Plan.shape.id.describe("The launch to change. Leave it out for a new one."),
        project: Plan.shape.project.describe("The project's slug, from get_launches."),
        day: Plan.shape.day.describe("The day it goes out, as YYYY-MM-DD."),
        places: Plan.shape.places.describe("All of its places, by id. This replaces the list."),
      },
      annotations: { destructiveHint: false },
    },
    (plan) =>
      answer(async () => {
        const id = await launches.save(plan);
        await did(plan.id ? "changed a launch" : "planned a launch");
        return { id, studioUrl: page };
      }),
  );

  server.registerTool(
    "remove_launch",
    {
      description:
        `Remove a launch and everything prepared for it, only when ${OWNER} asks you to. It can't be ` +
        "brought back. Its links keep working, and its visits stay counted.",
      inputSchema: { id: Removal.shape.id.describe("The launch's id, from get_launches.") },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      answer(async () => {
        await launches.remove(id);
        await did("removed a launch");
        return { removed: id };
      }),
  );

  server.registerTool(
    "prepare_launch_post",
    {
      description:
        `Prepare what ${OWNER} will post at one place of a launch. It's saved in the studio, where ` +
        `${OWNER} changes it, copies it and posts it by hand. Read the project's page first, use only ` +
        `facts from there or from ${OWNER}, and write as ${OWNER}, plainly, saying that ${OWNER} made ` +
        "it. Write each place its own post. Follow the place's rule and limits, and use its own link " +
        "from get_launches. A place with postsByHand doesn't allow AI-written posts, so title and text " +
        "are refused there: give short facts in notes, never sentences to copy. What you leave out " +
        `stays as it was. Keep ${OWNER}'s wording where ${OWNER} has changed it.`,
      inputSchema: {
        launch: Preparation.shape.launch.describe("The launch's id."),
        place: Preparation.shape.place.describe("The place's id. The launch must include it."),
        title: Preparation.shape.title.describe("Only for places that have one."),
        text: Preparation.shape.text.describe("The post itself, or the place's description."),
        notes: Preparation.shape.notes.describe(
          `Only for ${OWNER}: what to check or do there, and facts to use.`,
        ),
        video: Preparation.shape.video.describe(
          "A video on this site, as /media/….mp4. Use the project's, or get_video_upload_link. Empty takes it away.",
        ),
        pictures: Preparation.shape.pictures.describe(
          "Pictures on this site, best first, as /images/… or /media/…. Use the project's, or add_image.",
        ),
        replaces: Preparation.shape.replaces.describe(
          "The savedAt of the post that's there now, if there is one. It stops overwrites.",
        ),
      },
      annotations: { destructiveHint: false },
    },
    (preparation) =>
      answer(async () => {
        const savedAt = await launches.prepare(preparation, true);
        await did("prepared a launch post");
        return { savedAt, studioUrl: page };
      }),
  );
}
