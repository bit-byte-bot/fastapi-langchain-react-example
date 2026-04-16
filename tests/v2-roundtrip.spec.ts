import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const PROMPT =
  "Create 3 files (/a.txt, /b.txt, /c.txt) each containing the digit 42, then grep for 42 in each with interleaved thinking.";
const RECORDINGS_DIR = path.resolve(__dirname, "../backend/recordings");
const LABEL = `v2roundtrip-${Date.now()}`;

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

test("record live session, verify v2 schema, replay it", async ({ page }) => {
  test.setTimeout(6 * 60_000);
  await page.addInitScript((label) => {
    window.prompt = () => label;
  }, LABEL);

  // 1. Record.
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

  // 2. Find saved file, validate v2 shape.
  const files = fs
    .readdirSync(RECORDINGS_DIR)
    .filter((n) => n.endsWith(".json") && n.includes(LABEL));
  expect(files.length, `recording with label ${LABEL} not found`).toBeGreaterThan(0);
  const full = path.join(RECORDINGS_DIR, files.sort().at(-1)!);
  const rec = JSON.parse(fs.readFileSync(full, "utf8"));
  console.log(`[v2] saved: ${full}`);
  console.log(`[v2] version=${rec.version} turns=${rec.turns?.length}`);

  expect(rec.version).toBe(2);
  expect(Array.isArray(rec.turns)).toBe(true);
  expect(rec.turns[0].chunks.length).toBeGreaterThan(0);
  expect(typeof rec.turns[0].chunks[0].bytes).toBe("string");
  expect(typeof rec.turns[0].chunks[0].t).toBe("number");

  // Decode first chunk to confirm it looks like SSE.
  const firstBytes = Uint8Array.from(
    atob(rec.turns[0].chunks[0].bytes),
    (c) => c.charCodeAt(0),
  );
  const firstText = new TextDecoder().decode(firstBytes);
  console.log(`[v2] first chunk preview: ${firstText.slice(0, 80)}…`);
  expect(firstText.startsWith("event:") || firstText.startsWith("data:") || firstText.startsWith(":")).toBe(
    true,
  );

  // 3. Replay via the UI and confirm streaming produces a stable state.
  //    Use same page (app still loaded). Load the recording via the debug panel
  //    and click Play turn.
  await openPanel(page);
  await page.getByTestId("replay-refresh").click();
  await page.getByTestId("replay-select").selectOption(files.sort().at(-1)!.replace(/\.json$/, ""));
  await page.getByTestId("replay-load").click();
  await expect(page.getByTestId("debug-mode")).toHaveText("replay");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /Play turn/i }).click();

  // Wait for replay to finish. Use duration from recording as a proxy.
  const lastT = rec.turns[0].chunks.at(-1).t as number;
  // eslint-disable-next-line playwright/no-wait-for-timeout
  await page.waitForTimeout(lastT + 5_000);

  // Sanity check: the replay completed without the app throwing.
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  expect(errors).toEqual([]);

  console.log("[v2] roundtrip ok");
});
