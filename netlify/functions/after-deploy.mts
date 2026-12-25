/** A deploy starts with an empty cache. This opens the public pages, so that no visitor has to wait. */
import type { DeploySucceededEvent } from "@netlify/functions";
import { SITE } from "../../src/config.ts";
import { keepReady } from "../lib/http/keep-ready.ts";
import { runJob } from "../lib/jobs.ts";
import { isLive } from "../lib/storage/store.ts";

export default {
  async deploySucceeded({ deploy }: DeploySucceededEvent) {
    const { id, context, publishedAt, permalinkUrl } = deploy;
    const site = { deploy: { id, context, published: publishedAt !== null } };
    // The live site's permalink has a cache of its own, which visitors never see. A preview's fills the
    // cache of its other address, and its sslUrl is the live site.
    await runJob("keep-ready", site, () => keepReady(isLive(site) ? SITE : permalinkUrl));
  },
};
