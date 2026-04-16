import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const PROMPT =
  "Create 3 files (/a.txt, /b.txt, /c.txt) each with the digit 42, then grep for 42 in each with interleaved thinking.";
const RECORDINGS_DIR = path.resolve(__dirname, "../backend/recordings");
const LABEL = `doubleplay-${Date.now()}`;

async function openPanel(page: Page) {
  const panel = page.getByTestId("debug-panel");
  const isOpen = await panel
    .evaluate((el) => (el as HTMLElement).matches(":popover-open"))
    .catch(() => false);
  if (!isOpen) await page.getByTestId("debug-gear").click();
  await expect(panel).toBeVisible();
}

async function waitForIdle(page: Page) {
  await page.getByRole("button", { name: "Stop" }).waitFor({ timeout: 30_000 });
  await page
    .getByRole("button", { name: "Submit" })
    .waitFor({ timeout: 3 * 60_000 });
}

test("replay the same recording twice — second play must match the first", async ({
  page,
}) => {
  test.setTimeout(6 * 60_000);
  await page.addInitScript((label) => {
    window.prompt = () => label;
  }, LABEL);

  // Seed a recording.
  await page.goto("/");
  await openPanel(page);
  await page.getByTestId("record-start").click();
  await expect(page.getByTestId("debug-mode")).toHaveText("record");
  await page.keyboard.press("Escape");
  await page.getByRole("textbox").fill(PROMPT);
  await page.getByRole("textbox").press("Enter");
  await waitForIdle(page);
  await openPanel(page);
  await page.getByTestId("record-stop").click();
  await expect(page.getByTestId("debug-mode")).toHaveText("live", {
    timeout: 30_000,
  });

  const files = fs
    .readdirSync(RECORDINGS_DIR)
    .filter((n) => n.endsWith(".json") && n.includes(LABEL));
  const id = files.sort().at(-1)!.replace(/\.json$/, "");
  const saved = JSON.parse(
    fs.readFileSync(path.join(RECORDINGS_DIR, `${id}.json`), "utf8"),
  );
  const durationMs = saved.turns[0].chunks.at(-1).t as number;

  // Load the recording, play once, snapshot; play again, snapshot, compare.
  await openPanel(page);
  await page.getByTestId("replay-refresh").click();
  await page.getByTestId("replay-select").selectOption(id);
  await page.getByTestId("replay-load").click();
  await expect(page.getByTestId("debug-mode")).toHaveText("replay");
  await page.keyboard.press("Escape");

  const snapshot = async () =>
    page.evaluate(() => document.body.innerText);

  // --- First play ---
  await page.getByRole("button", { name: /Play turn/i }).click();
  // eslint-disable-next-line playwright/no-wait-for-timeout
  await page.waitForTimeout(durationMs + 3_000);
  const first = await snapshot();

  // --- Second play ---
  await page.getByRole("button", { name: /Play turn/i }).click();
  // eslint-disable-next-line playwright/no-wait-for-timeout
  await page.waitForTimeout(durationMs + 3_000);
  const second = await snapshot();

  // They should be identical. If the SDK double-concats, `second` will contain
  // repeated fragments that `first` doesn't.
  expect(second.length, "second play length differs from first").toBe(
    first.length,
  );
  expect(second).toBe(first);
});
