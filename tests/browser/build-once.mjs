/**
 * Loaded into the local server by Playwright, to fix a bug in Netlify's copy of its functions
 * (@netlify/functions-dev 2.0.25). It builds a function again for every request, in a folder that's
 * deleted once that request is answered. Requests that come close together share a build, so the
 * first one to finish deletes the code that the others are still loading, and those fail with
 * "Cannot find module". Without a folder for each request, a function is built when the server
 * starts and when its files change.
 */
import { isMainThread } from "node:worker_threads";

// Each function runs in a thread of its own, which loads this file too and has nothing to fix.
if (isMainThread) {
  const { FunctionsHandler } = await import("@netlify/functions-dev");
  const { match } = FunctionsHandler.prototype;
  FunctionsHandler.prototype.match = function (request) {
    this.globalBuildDirectory = undefined;
    return match.call(this, request);
  };
}
