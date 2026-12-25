/** A deploy starts with an empty cache. This opens the public pages, so that no visitor has to wait. */
import type { DeploySucceededEvent } from "@netlify/functions";
import { keepReady } from "../lib/http/keep-ready.ts";
import { runJob } from "../lib/jobs.ts";

export default {
  async deploySucceeded({ deploy }: DeploySucceededEvent) {
    const { id, context, publishedAt, permalinkUrl } = deploy;
    // Its own address, because its sslUrl is the live site even when it's a preview.
    const site = { deploy: { id, context, published: publishedAt !== null } };
    await runJob("keep-ready", site, () => keepReady(permalinkUrl));
  },
};
