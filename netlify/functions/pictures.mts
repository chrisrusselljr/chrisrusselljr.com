/**
 * Takes pictures of a draft, so that Claude can see how it looks from any app, even one with no
 * browser. The see_draft tool asks for them.
 *
 *   GET /mcp/pictures?pass=&device=&theme=&from=    { parts, pictures }, as JPEGs in base64
 *
 * It opens the draft's own preview page in a real browser here on Netlify, so drafts never go to
 * another company. It's a function of its own because the browser is large, and would slow down
 * every other tool.
 */
import type { Config, Context } from "@netlify/functions";
import { chromium, type Browser } from "playwright-core";
import { openConnections } from "../lib/connections.ts";
import { PictureRequest } from "../lib/pictures.ts";
import { fail, reply } from "../lib/reply.ts";

/** Each part is about as large as Claude can see without shrinking it. */
const DEVICES = {
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, part: 1400, atOnce: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, part: 780, atOnce: 3 },
};
const PATIENCE = 20_000;

export const config: Config = { path: "/mcp/pictures", method: "GET" };

export default async function pictures(request: Request, context: Context): Promise<Response> {
  const { origin, searchParams } = new URL(request.url);
  const given = searchParams.get("pass");
  // TEMPORARY, on previews only: does the browser start on Netlify?
  if (searchParams.has("check") && context.deploy.context === "deploy-preview") {
    const started = Date.now();
    try {
      const browser = await openBrowser(context);
      const page = await browser.newPage();
      await page.goto(`${origin}/blog/empowerment/`);
      const { length } = await page.screenshot({ type: "jpeg", fullPage: true });
      const version = browser.version();
      await browser.close();
      return reply({ version, length, ms: Date.now() - started });
    } catch (error) {
      return reply({ problem: String(error).slice(0, 1500), ms: Date.now() - started });
    }
  }
  const pass = await openConnections(context).checkPass("preview", given);
  if (!pass?.post) return fail(401, "This link has run out.");
  const asked = PictureRequest.safeParse(Object.fromEntries(searchParams));
  if (!asked.success) return fail(400, asked.error.issues[0].message);

  const { device, theme, from } = asked.data;
  const { part, atOnce, ...screen } = DEVICES[device];
  const browser = await openBrowser(context);
  try {
    const page = await browser.newPage({ ...screen, colorScheme: theme });
    page.setDefaultTimeout(PATIENCE);
    // A picture from another site could tell that site about the draft, so it's left out.
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await page.goto(`${origin}/studio/preview/${pass.post}/?pass=${given}`);
    const height = await page.evaluate(async () => {
      // Pictures further down only load once they're needed.
      const images = [...document.images];
      for (const image of images) image.loading = "eager";
      await Promise.all(images.map((image) => image.decode().catch(() => {})));
      await document.fonts.ready;
      return document.documentElement.scrollHeight;
    });

    // A sliver at the end is easier to see as the bottom of the part before it.
    const parts = Math.max(1, Math.ceil(height / part - 0.15));
    const taken: string[] = [];
    for (let index = from - 1; index < Math.min(parts, from - 1 + atOnce); index++) {
      const y = index * part;
      const isLast = index === parts - 1;
      const clip = {
        x: 0,
        y,
        width: screen.viewport.width,
        height: isLast ? height - y : part,
      };
      const picture = await page.screenshot({ type: "jpeg", quality: 80, fullPage: true, clip });
      taken.push(picture.toString("base64"));
    }
    return reply({ parts, pictures: taken });
  } finally {
    await browser.close();
  }
}

/** Netlify's servers have no browser, so one comes with this function. Here, it's Playwright's. */
async function openBrowser(context: Context): Promise<Browser> {
  if (context.deploy.context === "dev") return chromium.launch();
  // Says which system this is, because Netlify doesn't. The package reads it as it's imported.
  process.env.AWS_LAMBDA_JS_RUNTIME ??= "nodejs24.x";
  const { default: bundled } = await import("@sparticuz/chromium");
  bundled.setGraphicsMode = false;
  return chromium.launch({
    executablePath: await bundled.executablePath(),
    args: bundled.args.filter((arg) => !/web-security|insecure/.test(arg)),
  });
}
