import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const RECORDING_LABEL = "sonnet-4-5-interleaved-thinking-test2";
const RECORDING_FILE = path.resolve(
  __dirname,
  "../backend/recordings/20260416-084752-sonnet-4-5-interleaved-thinking-test2.json",
);

// Read the recording to estimate playback duration (event timestamps are ms).
function getRecordingDurationMs(): number {
  const raw = JSON.parse(fs.readFileSync(RECORDING_FILE, "utf8"));
  let last = 0;
  for (const turn of raw.turns ?? []) {
    for (const evt of turn.events ?? []) {
      if (typeof evt.t === "number" && evt.t > last) last = evt.t;
    }
  }
  return last;
}

test("replay sonnet-4-5 interleaved thinking test 2", async ({ page }) => {
  const durationMs = getRecordingDurationMs();
  test.setTimeout(durationMs + 60_000);

  await page.goto("/");

  // Wait for the gear button to appear (app mounted).
  const gear = page.getByTestId("debug-gear");
  await expect(gear).toBeVisible();
  await gear.click();

  // Popover should now be visible.
  const panel = page.getByTestId("debug-panel");
  await expect(panel).toBeVisible();

  // Pick the recording by its label substring.
  const select = page.getByTestId("replay-select");
  await expect(select).toBeVisible();

  // Find the matching option's value (filename id) and select it.
  const optionValue = await select
    .locator("option", { hasText: RECORDING_LABEL })
    .first()
    .getAttribute("value");
  expect(optionValue, `option for ${RECORDING_LABEL} not found`).toBeTruthy();
  await select.selectOption(optionValue!);

  // Load it -> mode flips to "replay" and ReplayControls render.
  await page.getByTestId("replay-load").click();
  await expect(page.getByTestId("debug-mode")).toHaveText("replay");

  // Close the gear popover so it doesn't cover the UI in the recording.
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();

  // Click Play turn in the ReplayControls strip.
  const playBtn = page.getByRole("button", { name: /Play turn/i });
  await expect(playBtn).toBeVisible();
  await playBtn.click();

  // Let the recording play out. Add a buffer for any trailing render work.
  // eslint-disable-next-line playwright/no-wait-for-timeout
  await page.waitForTimeout(durationMs + 5_000);
});
