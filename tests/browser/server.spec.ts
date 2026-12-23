/** The local server that these tests run against, so that it can't fail them at random. */
import { expect, test } from "@playwright/test";

test("one function answers several requests at once", async ({ request }) => {
  test.slow();
  // Each round starts the next request a little later, while the ones before it finish.
  for (let gap = 0; gap <= 100; gap += 10) {
    const answers = await Promise.all(
      [0, 1, 2, 3].map(async (place) => {
        await new Promise((resolve) => setTimeout(resolve, place * gap));
        const response = await request.get("/api/guestbook");
        return response.ok() ? "ok" : await response.text();
      }),
    );
    expect(answers, `${gap} ms apart`).toEqual(["ok", "ok", "ok", "ok"]);
  }
});
