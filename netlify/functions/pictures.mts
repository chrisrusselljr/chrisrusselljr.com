/**
 * Takes pictures of a draft, so that Claude can see how it looks from any app, even one with no
 * browser. The see_draft and see_share_card tools ask for them.
 *
 *   GET /mcp/pictures?pass=&device=&theme=&from=&heading=    { parts, pictures }, as JPEGs in base64
 *   GET /mcp/pictures?pass=&view=share    how the link looks when it's shared
 *
 * It opens the draft's own preview page in a real browser here on Netlify, so drafts never go to
 * another company. It's a function of its own because the browser is large, and would slow down
 * every other tool.
 */
import type { Config, Context } from "@netlify/functions";
import { chromium, type Browser } from "playwright-core";
import { openConnections } from "../lib/accounts/connections.ts";
import { findHeading, PictureRequest } from "../lib/posts/pictures.ts";
import { fail, reply } from "../lib/http/reply.ts";

/** Each part is about as large as Claude can see without shrinking it. */
const DEVICES = {
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, part: 1400, atOnce: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, part: 780, atOnce: 3 },
};
const PATIENCE = 20_000;
/** Leaves a little room above the heading that a picture starts at. */
const HEADROOM = 24;

export const config: Config = { path: "/mcp/pictures", method: "GET" };

export default async function pictures(request: Request, context: Context): Promise<Response> {
  const { origin, searchParams } = new URL(request.url);
  const given = searchParams.get("pass");
  const pass = await openConnections(context).checkPass("preview", given);
  if (!pass?.post) return fail(401, "This link has run out.");
  const asked = PictureRequest.safeParse(Object.fromEntries(searchParams));
  if (!asked.success) return fail(400, asked.error.issues[0].message);

  const { device, theme, from, heading } = asked.data;
  const view = searchParams.get("view") === "share" ? "share/" : "";
  const { part, atOnce, ...screen } = DEVICES[device];
  const browser = await openBrowser(context);
  try {
    const page = await browser.newPage({
      ...screen,
      colorScheme: theme,
      reducedMotion: "reduce", // so that videos show their posters
    });
    page.setDefaultTimeout(PATIENCE);
    // A picture from another site could tell that site about the draft, so it's left out.
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await page.goto(`${origin}/studio/preview/${pass.post}/${view}?pass=${given}`);
    const bottom = await page.evaluate(async () => {
      // Pictures further down only load once they're needed.
      const images = [...document.images];
      for (const image of images) image.loading = "eager";
      const posters = [...document.querySelectorAll("video")].map(({ poster }) =>
        Object.assign(new Image(), { src: poster }),
      );
      await Promise.all([...images, ...posters].map((image) => image.decode().catch(() => {})));
      // Code uses a font that readers' devices have, and Netlify's servers don't.
      const mono = new FontFace("Menlo", "url(/fonts/RobotoMono.woff2)");
      await mono.load().then(
        () => document.fonts.add(mono),
        () => {},
      );
      await document.fonts.ready;
      return document.documentElement.scrollHeight;
    });

    let top = 0;
    if (heading) {
      const headings = await page.locator(".prose :is(h1, h2, h3, h4)").evaluateAll((found) =>
        found.map((heading) => ({
          text: heading.textContent,
          y: heading.getBoundingClientRect().top + scrollY,
        })),
      );
      const found = findHeading(headings, heading);
      if (!found) {
        const names = headings.map(({ text }) => `“${text}”`).join(", ");
        return fail(404, `No heading says that. This post has ${names || "no headings"}.`);
      }
      top = Math.max(0, Math.round(found.y) - HEADROOM);
    }
    const height = bottom - top;

    // A sliver at the end is easier to see as the bottom of the part before it.
    const parts = Math.max(1, Math.ceil(height / part - 0.15));
    const taken: string[] = [];
    for (let index = from - 1; index < Math.min(parts, from - 1 + atOnce); index++) {
      const y = top + index * part;
      const isLast = index === parts - 1;
      const clip = {
        x: 0,
        y,
        width: screen.viewport.width,
        height: isLast ? bottom - y : part,
      };
      const picture = await page.screenshot({ type: "jpeg", quality: 80, fullPage: true, clip });
      taken.push(picture.toString("base64"));
    }
    return reply({ parts, pictures: taken });
  } finally {
    await browser.close();
  }
}

/**
 * Netlify's servers have no browser, so one comes with this function. It only runs on Linux, so the
 * local server uses Playwright's. There, the deploy's context is empty, or "dev" in Netlify's CLI.
 */
async function openBrowser(context: Context): Promise<Browser> {
  if (["", "dev"].includes(context.deploy.context)) return chromium.launch();
  // Says which system this is, because Netlify doesn't. The package reads it as it's imported.
  process.env.AWS_LAMBDA_JS_RUNTIME ??= "nodejs24.x";
  const { default: bundled } = await import("@sparticuz/chromium");
  bundled.setGraphicsMode = false;
  const executablePath = await bundled.executablePath(); // also says where its libraries are
  // The browser has no need for the site's keys, so it only gets what it can't start without.
  const { PATH, HOME, TMPDIR, LD_LIBRARY_PATH, FONTCONFIG_PATH } = process.env;
  return chromium.launch({
    executablePath,
    env: { PATH, HOME, TMPDIR, LD_LIBRARY_PATH, FONTCONFIG_PATH },
    args: bundled.args.filter((arg) => !/web-security|insecure/.test(arg)),
  });
}
