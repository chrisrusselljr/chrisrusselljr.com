/**
 * Loaded into the local server by Playwright, to fix a bug in Netlify's copy of its servers
 * (@netlify/dev-utils). It passes on a function's headers one by one, and each cookie replaces the one
 * before it, so only the last arrives. Here a second cookie is added to the first, as on the real site.
 */
import { ServerResponse } from "node:http";

const { setHeader } = ServerResponse.prototype;
ServerResponse.prototype.setHeader = function (name, value) {
  const earlier = name.toLowerCase() === "set-cookie" ? this.getHeader(name) : undefined;
  return setHeader.call(this, name, earlier ? [earlier, value].flat() : value);
};
