/** Apart from the browser tests, because the server they start clears away the finished site. */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  workers: 1, // anything running alongside would slow the page down
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: devices["Pixel 7"],
});
