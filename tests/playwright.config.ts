import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 5 * 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  outputDir: "artifacts",
  use: {
    baseURL: process.env.APP_URL ?? "http://localhost:5175",
    headless: true,
    viewport: { width: 1280, height: 800 },
    video: {
      mode: "on",
      size: { width: 1280, height: 800 },
    },
    trace: "off",
    screenshot: "off",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
